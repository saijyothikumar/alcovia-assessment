'use client';

import React, { useEffect, useRef, useState } from 'react';

/**
 * Interactive Mentor-Reveal editorial illustration adapted to the workspace palette
 * (#08261e deep forest, #eabf36 amber gold, #002c45 navy, #f7f7f3 alabaster).
 * Uses uniquely prefixed SVG IDs and container-relative coordinates so it stays
 * bounded cleanly inside its stage without global CSS/fixed-overlay bleed.
 */
export function MentorSceneIllustration() {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const blobRef = useRef<SVGCircleElement | null>(null);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    const svg = svgRef.current;
    const wrap = wrapRef.current;
    const blob = blobRef.current;
    if (!svg || !wrap || !blob) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const RAD = 240;
    const cur = { x: 590, y: 310 };
    let tg = { x: 590, y: 310 };
    let radiusScale = reduce ? 1 : 0;
    let targetRadiusScale = reduce ? 1 : 0;
    let introActive = !reduce;
    let rafId = 0;
    let running = false;
    const timers: ReturnType<typeof setTimeout>[] = [];

    function toSvgPoint(clientX: number, clientY: number) {
      if (!svg) return tg;
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const ctm = svg.getScreenCTM();
      if (!ctm) return tg;
      const mapped = pt.matrixTransform(ctm.inverse());
      return { x: mapped.x, y: mapped.y };
    }

    function scheduleFrame() {
      if (running) return;
      running = true;
      rafId = window.requestAnimationFrame(frame);
    }

    function frame() {
      const dR = targetRadiusScale - radiusScale;
      const dX = tg.x - cur.x;
      const dY = tg.y - cur.y;
      radiusScale += dR * 0.08;
      cur.x += dX * 0.14;
      cur.y += dY * 0.14;
      if (blob) {
        blob.setAttribute('cx', String(cur.x));
        blob.setAttribute('cy', String(cur.y));
        blob.setAttribute('r', String(Math.max(0, RAD * radiusScale)));
      }
      if (Math.abs(dR) > 0.002 || Math.abs(dX) > 0.25 || Math.abs(dY) > 0.25) {
        rafId = window.requestAnimationFrame(frame);
      } else {
        running = false;
        rafId = 0;
      }
    }

    if (reduce) {
      blob.setAttribute('cx', String(cur.x));
      blob.setAttribute('cy', String(cur.y));
      blob.setAttribute('r', String(RAD));
    } else {
      scheduleFrame();
    }

    function stopIntro() {
      introActive = false;
      for (const t of timers) clearTimeout(t);
      timers.length = 0;
    }

    const onPointerMove = (e: PointerEvent) => {
      stopIntro();
      tg = toSvgPoint(e.clientX, e.clientY);
      targetRadiusScale = 1;
      setHovered(true);
      scheduleFrame();
    };

    const onPointerDown = (e: PointerEvent) => {
      stopIntro();
      tg = toSvgPoint(e.clientX, e.clientY);
      targetRadiusScale = 1;
      setHovered(true);
      scheduleFrame();
    };

    const onPointerLeave = () => {
      targetRadiusScale = 0;
      setHovered(false);
      scheduleFrame();
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        targetRadiusScale = 0;
        setHovered(false);
        scheduleFrame();
      }
    };

    wrap.addEventListener('pointermove', onPointerMove);
    wrap.addEventListener('pointerdown', onPointerDown);
    wrap.addEventListener('pointerleave', onPointerLeave);
    wrap.addEventListener('pointerup', onPointerUp);

    if (!reduce) {
      const path: Array<[number, number]> = [
        [588, 290],
        [620, 310],
        [588, 350],
        [560, 290],
      ];
      timers.push(
        setTimeout(() => {
          if (!introActive) return;
          tg = { x: path[0]![0], y: path[0]![1] };
          cur.x = tg.x;
          cur.y = tg.y;
          targetRadiusScale = 1;
          setHovered(true);
          scheduleFrame();
        }, 900)
      );
      path.forEach((p, idx) => {
        timers.push(
          setTimeout(() => {
            if (introActive) {
              tg = { x: p[0], y: p[1] };
              scheduleFrame();
            }
          }, 1200 + idx * 700)
        );
      });
      timers.push(
        setTimeout(() => {
          if (introActive) {
            targetRadiusScale = 0;
            setHovered(false);
            scheduleFrame();
          }
          introActive = false;
        }, 1200 + path.length * 700 + 300)
      );
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      for (const t of timers) clearTimeout(t);
      wrap.removeEventListener('pointermove', onPointerMove);
      wrap.removeEventListener('pointerdown', onPointerDown);
      wrap.removeEventListener('pointerleave', onPointerLeave);
      wrap.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  return (
    <div
      ref={wrapRef}
      className="mentor-scene-wrap relative flex h-full w-full touch-none items-center justify-center overflow-hidden select-none"
    >
      <style>{`
        .mentor-scene-wrap {
          --ms-accent: #eabf36;
          --ms-pop-2: #d4af37;
          --ms-pop-3: #08261e;
          --ms-pop-4: #4f6b8e;
          --ms-ink: #0c0c0c;
          --ms-wood-a: #e8c499;
          --ms-wood-b: #bf8d5e;
          --ms-wood-leg: #ab7b4b;
          --ms-wood-body: #b88555;
          --ms-wood-face: #cca072;
          --ms-paper: #f7f7f3;
          --ms-frame: #e8dfd0;
          --ms-sill: #d8ccb8;
          --ms-device: #e9ebe6;
          --ms-device-2: #cfd4cd;
          --ms-device-line: #b5bdb4;
          --ms-sky-a: #cce4dc;
          --ms-sky-b: #f7f7f3;
          --ms-hill-a: #8ab89f;
          --ms-hill-b: #538a6d;
          --ms-sun: #fae596;
          --ms-leaf-a: #2f7d58;
          --ms-leaf-b: #16593b;
          --ms-pot: #ead5b8;
          --ms-screen-a: #0c382c;
          --ms-screen-b: #002c45;
          --ms-tee-a: #2f3b4d;
          --ms-tee-b: #162133;
          --ms-tee-c: #090f1a;
          --ms-rim: #f7e6ad;
          --ms-jeans-a: #2a4c78;
          --ms-jeans-b: #002c45;
          --ms-jeans-hi: #7fa2cf;
          --ms-chair-a: #2f4f46;
          --ms-chair-b: #08261e;
          --ms-chair-dk: #061c16;
          --ms-chair-wheel: #0c0c0c;
          --ms-chair-hi: #80a699;
          --ms-skin-t-a: #f0bb94;
          --ms-skin-t-b: #d4966f;
          --ms-skin-t-arm: #e0a47e;
          --ms-skin-t-ear: #c0805c;
          --ms-hair-t-a: #2d2630;
          --ms-hair-t-b: #120d16;
          --ms-skin-m-a: #c78a64;
          --ms-skin-m-b: #9b6143;
          --ms-skin-m-ear: #8a5237;
          --ms-hair-m: #1c171d;
          --ms-hair-grey: #b5afb9;
          --ms-blz-a: #21634f;
          --ms-blz-b: #08261e;
          --ms-blz-c: #041712;
          --ms-blz-sleeve: #154537;
          --ms-lapel-l: #3a7d67;
          --ms-lapel-d: #051c16;
          --ms-shirt: #f7f7f3;
          --ms-trs: #243854;
          --ms-shoe: #4a3123;
          --ms-steam: #78827b;
        }
        .ms-head {
          transform-origin: 246px 330px;
          transition: transform 0.9s cubic-bezier(.3, 1.2, .4, 1);
        }
        .ms-up .ms-head {
          transform: rotate(-7deg);
        }
        .ms-cloud {
          animation: ms-drift 38s ease-in-out infinite alternate;
        }
        @keyframes ms-drift {
          to { transform: translateX(28px); }
        }
        .ms-steam {
          animation: ms-rise 4s ease-in-out infinite;
        }
        @keyframes ms-rise {
          0%, 100% { opacity: .25; transform: translateY(0); }
          50% { opacity: .6; transform: translateY(-6px); }
        }
        @media (prefers-reduced-motion: reduce) {
          .mentor-scene-wrap * { animation: none !important; transition: none !important; }
        }
      `}</style>

      <svg
        ref={svgRef}
        className={`h-full w-full max-w-4xl overflow-visible ${hovered ? 'ms-up' : ''}`}
        viewBox="0 60 1200 580"
        preserveAspectRatio="xMidYMid meet"
        aria-label="A teen builder working at a computer desk; moving the pointer reveals their mentor behind them."
      >
        <defs>
          <linearGradient id="mentor-gWd" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--ms-wood-a)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ms-wood-b)' }} />
          </linearGradient>
          <linearGradient id="mentor-gTee" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" style={{ stopColor: 'var(--ms-tee-a)' }} />
            <stop offset=".45" style={{ stopColor: 'var(--ms-tee-b)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ms-tee-c)' }} />
          </linearGradient>
          <linearGradient id="mentor-gJn" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--ms-jeans-a)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ms-jeans-b)' }} />
          </linearGradient>
          <linearGradient id="mentor-gST" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--ms-skin-t-a)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ms-skin-t-b)' }} />
          </linearGradient>
          <linearGradient id="mentor-gSM" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--ms-skin-m-a)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ms-skin-m-b)' }} />
          </linearGradient>
          <linearGradient id="mentor-gHT" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--ms-hair-t-a)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ms-hair-t-b)' }} />
          </linearGradient>
          <linearGradient id="mentor-gCh" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" style={{ stopColor: 'var(--ms-chair-a)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ms-chair-b)' }} />
          </linearGradient>
          <linearGradient id="mentor-gScr" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--ms-screen-a)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ms-screen-b)' }} />
          </linearGradient>
          <linearGradient id="mentor-gBz" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" style={{ stopColor: 'var(--ms-blz-a)' }} />
            <stop offset=".55" style={{ stopColor: 'var(--ms-blz-b)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ms-blz-c)' }} />
          </linearGradient>
          <linearGradient id="mentor-gSky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--ms-sky-a)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ms-sky-b)' }} />
          </linearGradient>
          <filter id="mentor-blur3">
            <feGaussianBlur stdDeviation="3" />
          </filter>
          <filter
            id="mentor-liq"
            filterUnits="userSpaceOnUse"
            x="-400"
            y="-200"
            width="2000"
            height="1000"
            colorInterpolationFilters="sRGB"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.008 0.012"
              numOctaves="2"
              seed="4"
              result="n"
            >
              <animate
                attributeName="baseFrequency"
                dur="26s"
                values="0.008 0.012;0.013 0.008;0.008 0.012"
                repeatCount="indefinite"
              />
            </feTurbulence>
            <feDisplacementMap
              in="SourceGraphic"
              in2="n"
              scale="52"
              xChannelSelector="R"
              yChannelSelector="G"
              result="d"
            />
            <feGaussianBlur in="d" stdDeviation="9" result="b" />
            <feColorMatrix in="b" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 22 -9" result="t" />
            <feGaussianBlur in="t" stdDeviation=".9" />
          </filter>
          <mask id="mentor-rv" maskUnits="userSpaceOnUse" x="-400" y="-200" width="2000" height="1000">
            <rect x="-400" y="-200" width="2000" height="1000" fill="#000" />
            <circle ref={blobRef} cx="580" cy="330" r="0" fill="#fff" filter="url(#mentor-liq)" />
          </mask>
        </defs>

        {/* Window (right wall) */}
        <g transform="translate(900 0)">
          <rect x="52" y="82" width="166" height="206" rx="8" style={{ fill: 'var(--ms-frame)' }} />
          <rect x="62" y="92" width="146" height="186" rx="3" fill="url(#mentor-gSky)" />
          <path
            d="M62 236C100 210 130 216 160 230C180 218 196 220 208 226V278H62Z"
            style={{ fill: 'var(--ms-hill-a)' }}
          />
          <path
            d="M62 262C110 244 160 252 208 252V278H62Z"
            style={{ fill: 'var(--ms-hill-b)' }}
          />
          <g className="ms-cloud" style={{ fill: 'var(--ms-paper)' }}>
            <rect x="76" y="116" width="54" height="14" rx="7" />
            <rect x="90" y="108" width="30" height="14" rx="7" />
          </g>
          <circle cx="170" cy="130" r="14" style={{ fill: 'var(--ms-sun)' }} />
          <rect x="133" y="92" width="4" height="186" style={{ fill: 'var(--ms-frame)' }} />
          <rect x="62" y="176" width="146" height="4" style={{ fill: 'var(--ms-frame)' }} />
          <rect x="44" y="286" width="182" height="10" rx="3" style={{ fill: 'var(--ms-sill)' }} />
        </g>

        {/* Bookshelf & Plant */}
        <g transform="translate(470 0)">
          <rect x="270" y="196" width="190" height="9" rx="3" fill="url(#mentor-gWd)" />
          <path d="M298 196l6-30h30l6 30z" style={{ fill: 'var(--ms-pot)' }} />
          <path
            d="M319 166c-24-10-30-34-24-52 18 6 28 26 24 52zM319 166c6-24 24-40 44-42-2 22-18 40-44 42zM319 166c-4-22 2-44 14-58 6 20 0 44-14 58z"
            style={{ fill: 'var(--ms-leaf-a)' }}
          />
          <path
            d="M319 166c-24-10-30-34-24-52 18 6 28 26 24 52z"
            style={{ fill: 'var(--ms-leaf-b)' }}
          />
          <rect x="384" y="150" width="16" height="46" rx="2" style={{ fill: 'var(--ms-accent)' }} />
          <rect x="402" y="158" width="14" height="38" rx="2" style={{ fill: 'var(--ms-pop-2)' }} />
          <rect x="418" y="146" width="18" height="50" rx="2" style={{ fill: 'var(--ms-pop-3)' }} />
          <rect
            x="438"
            y="164"
            width="14"
            height="32"
            rx="2"
            transform="rotate(8 445 196)"
            style={{ fill: 'var(--ms-pop-4)' }}
          />
        </g>

        {/* Mentor (masked behind liquid spotlight) */}
        <g mask="url(#mentor-rv)">
          <ellipse cx="588" cy="584" rx="110" ry="11" fill="#000" opacity=".18" filter="url(#mentor-blur3)" />
          <g transform="translate(588 576) scale(.92)">
            <path d="M-32-255H32L30-12H5L0-170L-5-12H-30Z" style={{ fill: 'var(--ms-trs)' }} />
            <path
              d="M-34-14H-4V0H-46Q-46-8-34-14ZM34-14H4V0H46Q46-8 34-14Z"
              style={{ fill: 'var(--ms-shoe)' }}
            />
            <path
              d="M-68-372L-84-290L-50-226"
              fill="none"
              style={{ stroke: 'var(--ms-blz-sleeve)' }}
              strokeWidth="32"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M-56-392Q0-412 56-392Q72-384 72-352L66-196Q0-176-66-196L-72-352Q-72-384-56-392Z"
              fill="url(#mentor-gBz)"
            />
            <path
              d="M-72-352L-66-196"
              style={{ stroke: 'var(--ms-rim)' }}
              strokeWidth="3"
              opacity=".65"
              fill="none"
            />
            <path d="M-20-398L0-290L20-398Z" style={{ fill: 'var(--ms-shirt)' }} />
            <path
              d="M-56-392L-20-398L0-290L-20-258L-62-318Z"
              style={{ fill: 'var(--ms-lapel-l)' }}
              opacity=".75"
            />
            <path
              d="M56-392L20-398L0-290L20-258L62-318Z"
              style={{ fill: 'var(--ms-lapel-d)' }}
              opacity=".55"
            />
            <circle cx="0" cy="-246" r="2.8" style={{ fill: 'var(--ms-accent)' }} />
            <circle cx="0" cy="-214" r="2.8" style={{ fill: 'var(--ms-accent)' }} />
            <path
              d="M62-372Q94-300 84-246"
              fill="none"
              style={{ stroke: 'var(--ms-blz-b)' }}
              strokeWidth="30"
              strokeLinecap="round"
            />
            <rect x="-9" y="-424" width="22" height="34" style={{ fill: 'var(--ms-skin-m-b)' }} />
            <g transform="translate(6 -448) scale(1.1)">
              <path
                d="M-26-6C-26-28-10-37 4-36C20-35 28-24 27-12C27-8 29-4 32 0C33 2 32 4 29 5C29 8 30 9 29 12C29 15 27 17 26 19C26 24 22 29 14 30C8 31 4 30-2 28C-14 24-26 14-26-6Z"
                fill="url(#mentor-gSM)"
              />
              <ellipse cx="-6" cy="7" rx="5" ry="8" style={{ fill: 'var(--ms-skin-m-ear)' }} />
              <path
                d="M-15 12C-10 28 8 36 20 30C26 26 28 20 27 14C24 19 14 21 5 19C-2 19-9 17-15 12Z"
                style={{ fill: 'var(--ms-hair-m)' }}
              />
              <path
                d="M-29 6C-35-22-21-41 2-42C22-42 33-31 31-14C26-23 14-27 4-23C-6-19-14-10-14 6Z"
                style={{ fill: 'var(--ms-hair-m)' }}
              />
              <path
                d="M-27 2C-30-14-24-26-14-32C-18-20-18-8-17 4Z"
                style={{ fill: 'var(--ms-hair-grey)' }}
                opacity=".8"
              />
              <path d="M22 12Q25.5 16 29 12" fill="none" stroke="#f2d3c0" strokeWidth="2" strokeLinecap="round" />
              <path
                d="M12-16Q18-19 25-15"
                fill="none"
                style={{ stroke: 'var(--ms-hair-m)' }}
                strokeWidth="2.8"
                strokeLinecap="round"
              />
              <circle
                cx="17"
                cy="-7"
                r="8.5"
                fill="#fff"
                fillOpacity=".22"
                style={{ stroke: 'var(--ms-ink)' }}
                strokeWidth="2"
              />
              <path d="M8.5-7L-8-5" style={{ stroke: 'var(--ms-ink)' }} strokeWidth="2" strokeLinecap="round" />
              <ellipse cx="17" cy="-7" rx="2.2" ry="2.8" style={{ fill: 'var(--ms-ink)' }} />
              <circle cx="17.8" cy="-8" r=".9" fill="#fff" />
              <path
                d="M32-28C36-18 36-4 32 8"
                fill="none"
                style={{ stroke: 'var(--ms-accent)' }}
                strokeWidth="2.4"
                opacity=".85"
                strokeLinecap="round"
              />
            </g>
          </g>
        </g>

        {/* Desk, Monitor, Mug & Student Builder */}
        <g transform="translate(500 0)">
          <ellipse cx="402" cy="604" rx="30" ry="4" fill="#000" opacity=".18" filter="url(#mentor-blur3)" />
          <ellipse cx="579" cy="604" rx="76" ry="5" fill="#000" opacity=".18" filter="url(#mentor-blur3)" />
          <rect x="396" y="458" width="12" height="142" rx="2" style={{ fill: 'var(--ms-wood-leg)' }} />
          <rect x="396" y="458" width="3" height="142" style={{ fill: 'var(--ms-paper)' }} opacity=".3" />
          <rect x="520" y="458" width="118" height="140" rx="4" style={{ fill: 'var(--ms-wood-body)' }} />
          <rect x="520" y="590" width="118" height="8" rx="2" style={{ fill: 'var(--ms-wood-leg)' }} />
          <g style={{ fill: 'var(--ms-wood-face)' }}>
            <rect x="528" y="466" width="102" height="38" rx="3" />
            <rect x="528" y="508" width="102" height="38" rx="3" />
            <rect x="528" y="550" width="102" height="34" rx="3" />
          </g>
          <g style={{ fill: 'var(--ms-paper)' }}>
            <rect x="561" y="481" width="36" height="5" rx="2.5" />
            <rect x="561" y="523" width="36" height="5" rx="2.5" />
            <rect x="561" y="563" width="36" height="5" rx="2.5" />
          </g>
          <rect x="300" y="458" width="338" height="9" fill="#000" opacity=".12" filter="url(#mentor-blur3)" />
          <rect x="296" y="438" width="350" height="20" rx="6" fill="url(#mentor-gWd)" />
          <rect x="300" y="438" width="342" height="3" rx="1.5" style={{ fill: 'var(--ms-paper)' }} opacity=".55" />

          {/* Monitor */}
          <rect x="478" y="424" width="16" height="16" style={{ fill: 'var(--ms-device-2)' }} />
          <ellipse cx="486" cy="439" rx="40" ry="5" style={{ fill: 'var(--ms-device-2)' }} />
          <g transform="translate(418 320) skewY(6.6)">
            <rect x="-7" y="-7" width="152" height="106" rx="7" style={{ fill: 'var(--ms-device)' }} />
            <rect
              x="-7"
              y="-7"
              width="152"
              height="106"
              rx="7"
              fill="none"
              style={{ stroke: 'var(--ms-device-line)' }}
              strokeWidth="1.5"
            />
            <rect x="0" y="0" width="138" height="92" rx="3" fill="url(#mentor-gScr)" />
            <g style={{ fill: 'var(--ms-paper)' }}>
              <rect x="10" y="10" width="46" height="6" rx="3" />
              <g opacity=".65">
                <rect x="10" y="24" width="84" height="4" rx="2" />
                <rect x="10" y="34" width="66" height="4" rx="2" />
                <rect x="10" y="44" width="92" height="4" rx="2" />
              </g>
              <rect x="10" y="58" width="40" height="22" rx="4" opacity=".45" />
              <rect x="58" y="58" width="40" height="22" rx="4" opacity=".28" />
            </g>
            <path
              d="M104 86l12-22l10 12l8-18"
              fill="none"
              style={{ stroke: 'var(--ms-accent)' }}
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
          <path d="M326 437L424 437L430 431L336 431Z" style={{ fill: 'var(--ms-device)' }} />
          <path d="M336 431L430 431" stroke="#fff" strokeWidth="1.5" />

          {/* Mug */}
          <rect x="588" y="413" width="26" height="25" rx="5" style={{ fill: 'var(--ms-accent)' }} />
          <path
            d="M614 419q12 0 12 8q0 8-12 8"
            fill="none"
            style={{ stroke: 'var(--ms-accent)' }}
            strokeWidth="4"
          />
          <path
            className="ms-steam"
            d="M596 407q-5-8 0-14q5-6 0-12M606 407q-5-8 0-14q5-6 0-12"
            fill="none"
            style={{ stroke: 'var(--ms-steam)' }}
            strokeWidth="2"
            strokeLinecap="round"
          />

          {/* Teen Builder */}
          <ellipse cx="240" cy="606" rx="120" ry="10" fill="#000" opacity=".18" filter="url(#mentor-blur3)" />
          <path
            d="M156 500C138 460 140 400 165 350L190 352C176 400 176 450 190 495Z"
            fill="url(#mentor-gCh)"
          />
          <path
            d="M165 350L190 352"
            style={{ stroke: 'var(--ms-chair-hi)' }}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <rect x="196" y="516" width="10" height="72" style={{ fill: 'var(--ms-chair-dk)' }} />
          <path
            d="M201 586L146 598M201 586L256 598"
            style={{ stroke: 'var(--ms-chair-dk)' }}
            strokeWidth="7"
            strokeLinecap="round"
          />
          <circle cx="146" cy="600" r="6" style={{ fill: 'var(--ms-chair-wheel)' }} />
          <circle cx="256" cy="600" r="6" style={{ fill: 'var(--ms-chair-wheel)' }} />
          <path
            d="M150 500Q150 490 162 490L290 492Q302 494 299 506Q296 517 284 517L162 517Q150 517 150 506Z"
            fill="url(#mentor-gCh)"
          />
          <path d="M225 492L330 486" stroke="url(#mentor-gJn)" strokeWidth="40" strokeLinecap="round" />
          <path d="M330 486L338 588" stroke="url(#mentor-gJn)" strokeWidth="34" strokeLinecap="round" />
          <path
            d="M225 474L330 468"
            style={{ stroke: 'var(--ms-jeans-hi)' }}
            strokeWidth="3"
            opacity=".5"
            strokeLinecap="round"
          />
          <path d="M318 586L318 600L380 600Q392 596 382 586L354 580Z" style={{ fill: 'var(--ms-paper)' }} />
          <path d="M318 596H384" style={{ stroke: 'var(--ms-accent)' }} strokeWidth="3" />
          <path
            d="M195 494C186 440 190 392 212 358L252 352C270 372 278 432 268 494Z"
            fill="url(#mentor-gTee)"
          />
          <path
            d="M195 494C186 440 190 392 212 358"
            fill="none"
            style={{ stroke: 'var(--ms-rim)' }}
            strokeWidth="3"
            opacity=".7"
            strokeLinecap="round"
          />
          <path
            d="M254 408l3 7l7 1l-5 5l1 7l-6-4l-6 4l1-7l-5-5l7-1z"
            style={{ fill: 'var(--ms-accent)' }}
          />
          <path d="M232 322L252 322L254 360L230 360Z" style={{ fill: 'var(--ms-skin-t-b)' }} />
          <path
            d="M226 358Q242 374 258 358"
            fill="none"
            style={{ stroke: 'var(--ms-tee-a)' }}
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <ellipse cx="226" cy="346" rx="11" ry="13" style={{ fill: 'var(--ms-ink)' }} />
          <ellipse cx="226" cy="346" rx="6" ry="8" style={{ fill: 'var(--ms-accent)' }} />
          <g className="ms-head">
            <g transform="translate(246 298) scale(.92)">
              <path
                d="M-26-6C-26-28-10-37 4-36C20-35 28-24 27-12C27-8 29-4 32 0C33 2 32 4 29 5C29 8 30 9 29 12C29 15 27 17 26 19C26 24 22 29 14 30C8 31 4 30-2 28C-14 24-26 14-26-6Z"
                fill="url(#mentor-gST)"
              />
              <ellipse cx="-6" cy="7" rx="5" ry="8" style={{ fill: 'var(--ms-skin-t-b)' }} />
              <ellipse cx="-6" cy="7" rx="2.4" ry="4.6" style={{ fill: 'var(--ms-skin-t-ear)' }} />
              <path
                d="M-30 9C-38-22-22-46 4-46C26-46 38-30 33-10C28-24 14-28 4-24C-8-20-16-10-16 9Z"
                fill="url(#mentor-gHT)"
              />
              <path
                d="M-8-44C-4-54 10-54 16-46C8-48 0-48-8-44ZM14-44C22-52 34-46 36-36C30-40 22-42 14-44Z"
                fill="url(#mentor-gHT)"
              />
              <path
                d="M10-26C16-24 24-24 29-20"
                fill="none"
                stroke="#6a5470"
                strokeWidth="2"
                strokeLinecap="round"
                opacity=".7"
              />
              <ellipse cx="14" cy="6" rx="6.5" ry="3.8" style={{ fill: 'var(--ms-accent)' }} opacity=".3" />
              <path
                d="M11-16Q17-20 24-16"
                fill="none"
                style={{ stroke: 'var(--ms-hair-t-b)' }}
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <ellipse cx="17" cy="-7" rx="2.4" ry="3.2" style={{ fill: 'var(--ms-ink)' }} />
              <circle cx="17.8" cy="-8.2" r="1" fill="#fff" />
              <path d="M21 14Q25.5 18 29 13" fill="none" stroke="#9a4a3c" strokeWidth="2" strokeLinecap="round" />
              <path
                d="M30-26C34-18 34-8 31 0"
                fill="none"
                style={{ stroke: 'var(--ms-rim)' }}
                strokeWidth="2.2"
                opacity=".75"
                strokeLinecap="round"
              />
            </g>
          </g>
          <path
            d="M240 396L254 426L330 428"
            fill="none"
            style={{ stroke: 'var(--ms-skin-t-arm)' }}
            strokeWidth="19"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M230 374L243 400" stroke="url(#mentor-gTee)" strokeWidth="29" strokeLinecap="round" />
          <ellipse cx="342" cy="430" rx="14" ry="8" style={{ fill: 'var(--ms-skin-t-arm)' }} />
        </g>

        {/* Mentor hand resting on chair */}
        <g mask="url(#mentor-rv)">
          <g transform="translate(588 576) scale(.92)">
            <path
              d="M90-272Q92-258 86-248"
              fill="none"
              style={{ stroke: 'var(--ms-blz-b)' }}
              strokeWidth="30"
              strokeLinecap="round"
            />
            <ellipse cx="86" cy="-236" rx="13" ry="9" fill="url(#mentor-gSM)" />
          </g>
        </g>
      </svg>
    </div>
  );
}
