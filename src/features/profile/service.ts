import type { Sql } from 'postgres';
import type { SessionClaims, UserRole } from '@/core/security';
import { appendAuditLog } from '@/db/audit';
import { getDbVirtualClock } from '@/db/clock-repo';
import { parseJsonColumn } from '@/db/json';

export async function getUserProfile(sql: Sql, claims: SessionClaims) {
  const [u] = await sql<{
    id: string;
    name: string;
    email: string;
    phone: string | null;
    role: string;
    must_change_password: boolean;
    accessibility_json: unknown;
  }[]>`
    SELECT id, name, email, phone, role, must_change_password, accessibility_json
    FROM users WHERE id = ${claims.sub} LIMIT 1;
  `;

  let studentDetails: {
    studentId: string;
    publicCode: string;
    grade: string | null;
    parentName: string;
    parentCode: string | null;
    parentPhone: string;
    parentEmail: string;
    croName: string;
    croCode: string | null;
    pendingParentChange: {
      id: string;
      proposedParentName: string;
      proposedParentPhone: string;
      proposedParentEmail: string;
      status: string;
      createdAt: string;
    } | null;
  } | null = null;

  if (claims.role === 'STUDENT' && claims.studentId) {
    const [s] = await sql<{
      id: string;
      public_code: string;
      grade: string | null;
      parent_name: string;
      parent_code: string | null;
      parent_phone: string;
      parent_email: string;
      cro_name: string;
      cro_code: string | null;
      pending_change: {
        id: string;
        proposed_parent_name: string;
        proposed_parent_phone: string;
        proposed_parent_email: string;
        status: string;
        created_at: string;
      } | null;
    }[]>`
      SELECT s.id, s.public_code, s.grade,
             p.name AS parent_name, p.parent_code, p.phone AS parent_phone, p.email AS parent_email,
             c.name AS cro_name, c.cro_code,
             (
               SELECT json_build_object(
                 'id', pcr.id,
                 'proposed_parent_name', pcr.proposed_parent_name,
                 'proposed_parent_phone', pcr.proposed_parent_phone,
                 'proposed_parent_email', pcr.proposed_parent_email,
                 'status', pcr.status,
                 'created_at', pcr.created_at
               )
               FROM parent_change_requests pcr
               WHERE pcr.student_id = s.id AND pcr.status = 'pending'
               ORDER BY pcr.created_at DESC LIMIT 1
             ) AS pending_change
      FROM students s
      JOIN parents p ON p.id = s.parent_id
      JOIN cros c ON c.id = s.assigned_cro_id
      WHERE s.id = ${claims.studentId} AND s.archived_at IS NULL
      LIMIT 1;
    `;
    if (s) {
      const pcr = s.pending_change;
      studentDetails = {
        studentId: s.id,
        publicCode: s.public_code,
        grade: s.grade,
        parentName: s.parent_name,
        parentCode: s.parent_code,
        parentPhone: s.parent_phone,
        parentEmail: s.parent_email,
        croName: s.cro_name,
        croCode: s.cro_code,
        pendingParentChange: pcr
          ? {
              id: pcr.id,
              proposedParentName: pcr.proposed_parent_name,
              proposedParentPhone: pcr.proposed_parent_phone,
              proposedParentEmail: pcr.proposed_parent_email,
              status: pcr.status,
              createdAt: new Date(pcr.created_at).toISOString(),
            }
          : null,
      };
    }
  }

  const accessibility = u?.accessibility_json
    ? parseJsonColumn<{ highContrast: boolean; largeText: boolean; reducedMotion: boolean }>(
        u.accessibility_json as string | { highContrast: boolean; largeText: boolean; reducedMotion: boolean }
      )
    : { highContrast: false, largeText: false, reducedMotion: false };

  return {
    id: u?.id ?? claims.sub,
    name: u?.name ?? claims.name,
    email: u?.email ?? claims.email,
    phone: u?.phone ?? '',
    role: u?.role ?? claims.role,
    mustChangePassword: Boolean(u?.must_change_password),
    accessibility,
    studentDetails,
  };
}

export async function updateUserProfile(
  sql: Sql,
  claims: SessionClaims,
  input: {
    name?: string;
    phone?: string;
    accessibility?: { highContrast: boolean; largeText: boolean; reducedMotion: boolean };
  }
) {
  const now = (await getDbVirtualClock(sql)).now();
  await sql.begin(async (tx) => {
    if (input.name !== undefined) {
      await tx`UPDATE users SET name = ${input.name} WHERE id = ${claims.sub};`;
    }
    if (input.phone !== undefined) {
      await tx`UPDATE users SET phone = ${input.phone || null} WHERE id = ${claims.sub};`;
    }
    if (input.accessibility !== undefined) {
      await tx`
        UPDATE users SET accessibility_json = ${tx.json(input.accessibility as never)}
        WHERE id = ${claims.sub};
      `;
    }
    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role,
      action: 'USER_PROFILE_UPDATED',
      targetType: 'user',
      targetId: claims.sub,
      reason: 'User updated profile or accessibility preferences',
      diffJson: input,
      createdAt: now,
    });
  });
}

export async function requestStudentParentChange(
  sql: Sql,
  claims: SessionClaims,
  studentId: string,
  input: {
    proposedParentName: string;
    proposedParentPhone: string;
    proposedParentEmail: string;
    relationship: 'parent' | 'guardian';
    reason: string;
  }
): Promise<string> {
  const now = (await getDbVirtualClock(sql)).now();
  return sql.begin(async (tx) => {
    const [stu] = await tx<{ student_name: string; public_code: string }[]>`
      SELECT student_name, public_code FROM students WHERE id = ${studentId} AND archived_at IS NULL FOR UPDATE;
    `;
    if (!stu) {
      const err = new Error('Student not found');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    await tx`
      UPDATE parent_change_requests
      SET status = 'rejected', review_note = 'Superseded by newer student request', reviewed_at = ${now}
      WHERE student_id = ${studentId} AND status = 'pending';
    `;

    const [inserted] = await tx<{ id: string }[]>`
      INSERT INTO parent_change_requests (
        student_id, requested_by_user_id, proposed_parent_name, proposed_parent_phone,
        proposed_parent_email, relationship, reason, status, created_at
      )
      VALUES (
        ${studentId}, ${claims.sub}, ${input.proposedParentName},
        ${input.proposedParentPhone}, ${input.proposedParentEmail.toLowerCase()},
        ${input.relationship}, ${input.reason}, 'pending', ${now}
      )
      RETURNING id;
    `;

    await tx`
      INSERT INTO needs_attention (student_id, category, severity, summary, details, status, created_at)
      VALUES (
        ${studentId}, 'PARENT_CHANGE_APPROVAL', 'MEDIUM',
        ${`${stu.student_name} (#${stu.public_code}) requested a parent/guardian change (${input.proposedParentName})`},
        ${tx.json({
          requestId: inserted!.id,
          proposedParentName: input.proposedParentName,
          proposedParentPhone: input.proposedParentPhone,
          proposedParentEmail: input.proposedParentEmail.toLowerCase(),
          relationship: input.relationship,
          reason: input.reason,
        } as never)},
        'open', ${now}
      );
    `;

    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: 'STUDENT',
      action: 'PARENT_CHANGE_REQUESTED',
      targetType: 'student',
      targetId: studentId,
      reason: input.reason,
      diffJson: { requestId: inserted!.id, proposedParentEmail: input.proposedParentEmail },
      createdAt: now,
    });

    return inserted!.id;
  });
}

export async function listSupportTickets(sql: Sql) {
  const rows = await sql<{
    id: string;
    requester_name: string;
    requester_email: string;
    requester_role: string;
    subject: string;
    message: string;
    status: string;
    resolution_note: string | null;
    created_at: Date;
  }[]>`
    SELECT id, requester_name, requester_email, requester_role, subject, message, status, resolution_note, created_at
    FROM support_tickets
    ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, created_at DESC
    LIMIT 40;
  `;
  return rows.map((r) => ({
    id: r.id,
    requesterName: r.requester_name,
    requesterEmail: r.requester_email,
    requesterRole: r.requester_role,
    subject: r.subject,
    message: r.message,
    status: r.status,
    resolutionNote: r.resolution_note,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function createSupportTicket(
  sql: Sql,
  claims: SessionClaims | null,
  input: { name: string; email: string; subject: string; message: string }
): Promise<string> {
  const now = (await getDbVirtualClock(sql)).now();
  const [created] = await sql<{ id: string }[]>`
    INSERT INTO support_tickets (
      user_id, requester_name, requester_email, requester_role, subject, message, status, created_at
    )
    VALUES (
      ${claims?.sub ?? null}, ${input.name}, ${input.email.toLowerCase()},
      ${claims?.role ?? 'GUEST'}, ${input.subject}, ${input.message}, 'open', ${now}
    )
    RETURNING id;
  `;
  return created!.id;
}

export async function resolveSupportTicket(
  sql: Sql,
  claims: SessionClaims,
  input: { ticketId: string; status: 'in_progress' | 'resolved'; resolutionNote: string }
) {
  const now = (await getDbVirtualClock(sql)).now();
  await sql.begin(async (tx) => {
    await tx`
      UPDATE support_tickets
      SET status = ${input.status},
          resolution_note = ${input.resolutionNote},
          resolved_at = ${input.status === 'resolved' ? now : null}
      WHERE id = ${input.ticketId};
    `;
    await appendAuditLog(tx, {
      actorId: claims.sub,
      actorRole: claims.role as UserRole,
      action: 'SUPPORT_TICKET_UPDATED',
      targetType: 'support_ticket',
      targetId: input.ticketId,
      reason: input.resolutionNote,
      diffJson: { status: input.status },
      createdAt: now,
    });
  });
}
