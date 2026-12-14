'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Lock,
  Smartphone,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { OrgMark } from '@/components/icons/BrandIcons';
import type { StudentStage } from '@/core/state-machine';
import { getStageMeta, ORG_NAME } from '@/lib/brand';

type ApkState =
  | { status: 'invalid' }
  | { status: 'expired' }
  | { status: 'already_used' }
  | {
      status: 'valid';
      studentName: string;
      currentStage: StudentStage;
      installed: boolean;
      firstLoginDone: boolean;
    };

export function ApkHandshakeClient({
  token,
  initialState,
}: {
  token: string;
  initialState: ApkState;
}) {
  const [state, setState] = useState<ApkState>(initialState);
  const [deviceId, setDeviceId] = useState('android-pixel-8-sim');
  const [deviceOs, setDeviceOs] = useState('Android 14');
  const [storageMb, setStorageMb] = useState(2048);
  const [busyMode, setBusyMode] = useState<'install_boot' | 'first_login' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function runHandshake(mode: 'install_boot' | 'first_login') {
    if (busyMode) return;
    setBusyMode(mode);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/app/handshake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          mode,
          deviceId: deviceId.trim() || 'android-device-sim-01',
          ...(mode === 'install_boot'
            ? {
                devicePrecheck: {
                  os: deviceOs,
                  storageMb,
                  compatible: storageMb >= 250,
                },
              }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 410) {
          setState({ status: 'expired' });
        } else if (res.status === 409) {
          setState({ status: 'already_used' });
        } else {
          setErrorMsg(data.error || 'Handshake step failed');
        }
        return;
      }

      if (mode === 'install_boot') {
        setState((prev) =>
          prev.status === 'valid'
            ? { ...prev, installed: true, currentStage: 'APP_INSTALLED' }
            : prev
        );
      } else {
        setState((prev) =>
          prev.status === 'valid'
            ? {
                ...prev,
                installed: true,
                firstLoginDone: true,
                currentStage: 'FIRST_LOGIN_DONE',
              }
            : prev
        );
        window.location.assign('/app');
      }
    } catch {
      setErrorMsg(`Network error reaching ${ORG_NAME} app handshake service.`);
    } finally {
      setBusyMode(null);
    }
  }

  return (
    <main className="min-h-screen bg-[#f7f7f3] px-4 py-10 text-[#0c0c0c]">
      <div className="mx-auto max-w-lg">
        <header className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <OrgMark className="h-9 w-9" />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#08261e]">
                {ORG_NAME} Mobile
              </p>
              <h1 className="text-base font-semibold tracking-tight">
                Android App &amp; 3-Step Verification
              </h1>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#08261e]/15 bg-white px-3 py-1 text-xs font-medium text-[#08261e]">
            <Lock className="h-3.5 w-3.5" />
            Signed Deep Link
          </span>
        </header>

        <section className="rounded-2xl border border-black/10 bg-white p-6 shadow-sm sm:p-8">
          {state.status === 'invalid' ? (
            <div className="space-y-3 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-red-50 text-red-700">
                <TriangleAlert className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold">Invalid App Install Link</h2>
              <p className="text-sm text-[#555854]">
                This APK handshake link is not valid. Check the latest message in your
                WhatsApp/SMS inbox or ask Ops to re-send.
              </p>
            </div>
          ) : state.status === 'already_used' ? (
            <div className="space-y-3 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#08261e]/10 text-[#08261e]">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold">First Login Already Completed</h2>
              <p className="text-sm text-[#555854]">
                This single-use link has already verified your device. Open the Student App
                directly or sign in from <span className="font-mono">/login</span>.
              </p>
            </div>
          ) : state.status === 'expired' ? (
            <div className="space-y-3 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-amber-50 text-amber-800">
                <Clock className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold">APK Link Expired</h2>
              <p className="text-sm text-[#555854]">
                This app install link has expired. Ask your parent or Advisor (CRO) to trigger a
                fresh link from Ops Console.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3 border-b border-black/10 pb-4">
                <div>
                  <p className="text-xs font-medium text-[#555854]">Welcome</p>
                  <h2 className="text-xl font-semibold text-[#0c0c0c]">
                    {state.studentName}
                  </h2>
                </div>
                <span className="rounded-lg border border-black/10 bg-[#f7f7f3] px-2.5 py-1 text-[11px] font-medium text-[#08261e]">
                  {getStageMeta(state.currentStage).label}
                </span>
              </div>

              {/* 3-step attribution progress */}
              <ol className="space-y-2.5 rounded-xl border border-black/10 bg-[#f7f7f3] p-4 text-xs">
                <li className="flex items-center justify-between">
                  <span className="flex items-center gap-2 font-medium text-[#08261e]">
                    <CheckCircle2 className="h-4 w-4" />
                    Step 1: APK Deep Link Opened
                  </span>
                  <span className="font-mono text-[11px] text-[#555854]">Verified</span>
                </li>
                <li className="flex items-center justify-between">
                  <span
                    className={`flex items-center gap-2 font-medium ${
                      state.installed ? 'text-[#08261e]' : 'text-[#555854]'
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Step 2: APK Installed &amp; Boot Ping
                  </span>
                  <span className="font-mono text-[11px] text-[#555854]">
                    {state.installed ? 'Boot Recorded' : 'Reminders still active'}
                  </span>
                </li>
                <li className="flex items-center justify-between">
                  <span
                    className={`flex items-center gap-2 font-medium ${
                      state.firstLoginDone ? 'text-[#08261e]' : 'text-[#555854]'
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Step 3: First Login Confirmed
                  </span>
                  <span className="font-mono text-[11px] text-[#555854]">
                    {state.firstLoginDone ? 'Session Bound' : 'Cancels Stage 4'}
                  </span>
                </li>
              </ol>

              {errorMsg && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {errorMsg}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#0c0c0c]">
                  Device Identifier (Simulated Android APK Handshake)
                </label>
                <input
                  type="text"
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  minLength={3}
                  maxLength={80}
                  disabled={state.firstLoginDone}
                  className="mt-1.5 w-full rounded-xl border border-black/15 bg-white px-3.5 py-2 font-mono text-xs outline-none focus:border-[#08261e] disabled:bg-[#f7f7f3]"
                />
              </div>

              <div className="rounded-xl border border-black/10 bg-[#f7f7f3] p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0c0c0c]">Device Compatibility Pre-Check</span>
                  <span className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${storageMb >= 250 ? 'bg-emerald-100 text-emerald-900' : 'bg-red-100 text-red-800'}`}>
                    {storageMb >= 250 ? 'READY' : 'LOW STORAGE'}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <select
                    value={deviceOs}
                    onChange={(e) => setDeviceOs(e.target.value)}
                    disabled={state.firstLoginDone}
                    className="rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="Android 14">Android 14 (Recommended)</option>
                    <option value="Android 13">Android 13</option>
                    <option value="Android 12">Android 12</option>
                  </select>
                  <input
                    type="number"
                    min={100}
                    max={512000}
                    value={storageMb}
                    onChange={(e) => setStorageMb(Number(e.target.value))}
                    disabled={state.firstLoginDone}
                    aria-label="Free storage in MB"
                    className="rounded-lg border border-black/15 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => runHandshake('install_boot')}
                  disabled={busyMode !== null || state.firstLoginDone}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#08261e]/20 bg-white px-4 py-2.5 text-sm font-semibold text-[#08261e] transition hover:bg-[#08261e]/5 disabled:opacity-50"
                >
                  <Download className="h-4 w-4" />
                  {busyMode === 'install_boot'
                    ? 'Recording APK Install & Boot...'
                    : state.installed
                      ? 'Step 2 Complete (APK Booted on Device)'
                      : 'Simulate APK Download & First Boot (Step 2)'}
                </button>

                <button
                  type="button"
                  onClick={() => runHandshake('first_login')}
                  disabled={busyMode !== null}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#eabf36] px-4 py-3 text-sm font-semibold text-[#002c45] shadow-sm transition hover:brightness-95 disabled:opacity-50"
                >
                  {state.firstLoginDone ? (
                    <Sparkles className="h-4 w-4" />
                  ) : (
                    <Smartphone className="h-4 w-4" />
                  )}
                  {busyMode === 'first_login'
                    ? 'Confirming First Login & Opening Student App...'
                    : state.firstLoginDone
                      ? 'Re-enter Student App (/app)'
                      : 'Confirm First Login & Launch Student App (Step 3)'}
                </button>
              </div>

              <p className="text-[11px] leading-relaxed text-[#555854]">
                Installing the app (Step 2) keeps reminders active until first sign-in (Step 3) completes.
              </p>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
