import React, { useState } from 'react';
import { CIRCUITS, CircuitSlug, COMPOUND_COLOR, SEASON_ROUNDS, TEAMS, ThemeMode, TOTAL_LAPS } from '../game/constants';
import { formatTime, useGameStore } from '../game/store';
import { touchInput } from './PlayerCar';

const PICK_TEAMS = TEAMS.slice(0, 5);

export const HudOverlay: React.FC = () => {
  const s = useGameStore();
  const [tab, setTab] = useState<'race' | 'season' | 'garage'>('race');

  const revRatio = Math.max(0, Math.min(1, (s.rpm - 5500) / 7200));
  const litLeds = Math.round(revRatio * 10);

  return (
    <div className="hud-root">
      {/* LIVE BROADCAST HUD */}
      {s.phase !== 'menu' && (
        <>
          {/* Top-Left F1 TV Timing Tower */}
          <div className="tv-tower">
            <div className="tv-head">
              <span className="tv-pos">P{s.playerPos}<small>/{s.quali ? 1 : 22}</small></span>
              <span className="tv-lap">{s.quali ? 'QUALI' : `LAP ${s.lap}/${TOTAL_LAPS}`}</span>
              <span className="tv-time">{formatTime(s.raceTime)}</span>
            </div>
            {s.standings.map((row) => (
              <div key={row.code} className={`tv-row ${row.isPlayer ? 'me' : ''}`}>
                <span className="tv-num">{row.pos}</span>
                <span className="tv-bar" style={{ background: row.color }} />
                <span className="tv-code">{row.code}</span>
                <span className="tv-gap">{row.gap}</span>
              </div>
            ))}
          </div>

          {/* Top-Right Quick Controls */}
          <div className="tv-top-right">
            <button className="hud-chip" onClick={() => s.cycleCam()}>CAM: {s.camMode.toUpperCase()}</button>
            <button className={`hud-chip ${s.boxCalled ? 'active' : ''}`} onClick={() => s.callBox()}>
              {s.boxCalled ? 'BOXING' : 'BOX (B)'}
            </button>
            <button className={`hud-chip ${s.limiter ? 'active' : ''}`} onClick={() => s.toggleLimiter()}>
              LIM (L)
            </button>
            <button className="hud-chip" onClick={() => s.toggleSound()}>{s.soundOn ? 'SFX ON' : 'MUTED'}</button>
            <button className="hud-chip" onClick={() => s.backToMenu()}>MENU</button>
          </div>

          {/* Start Countdown 5 Red Lights */}
          {s.phase === 'countdown' && (
            <div className="start-lights">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className={`sl-lamp ${s.countdownLights >= i ? 'on' : ''}`} />
              ))}
            </div>
          )}

          {/* Center Event Banner (VSC, Pit Stop, Penalties, Quali) */}
          {(s.bannerMsg || s.vscActive) && (
            <div className={`race-banner ${s.vscActive ? 'vsc' : ''}`}>
              {s.vscActive ? `VIRTUAL SAFETY CAR · ${s.vscTimer.toFixed(0)}s · < 175 KM/H` : s.bannerMsg}
            </div>
          )}

          {/* Team Radio Card */}
          {s.radioMsg && (
            <div className="radio-card">
              <div className="radio-head">
                <strong>RACE ENGINEER</strong>
                <span>TEAM RADIO</span>
              </div>
              <p>"{s.radioMsg}"</p>
            </div>
          )}

          {/* Bottom-Right F1 Telemetry Cluster */}
          <div className="tele-box">
            <div className="shift-leds">
              {Array.from({ length: 10 }, (_, i) => {
                const cls = i < 4 ? 'g' : i < 7 ? 'r' : 'p';
                return <span key={i} className={`led ${i < litLeds ? `on ${cls}` : ''}`} />;
              })}
            </div>
            <div className="tele-main">
              <div className="gear-box">
                <div className="gear-num">{s.gear}</div>
                <small>{s.assists.autoGear ? 'AUTO' : 'MAN'}</small>
              </div>
              <div className="g-dot-wrap" title="G-Force">
                <span
                  className="g-dot"
                  style={{ transform: `translate(${Math.max(-14, Math.min(14, s.latG * 4))}px, ${Math.max(-14, Math.min(14, -s.longG * 3))}px)` }}
                />
              </div>
              <div className="spd-box">
                <strong>{s.speedKmh}</strong>
                <span>KM/H</span>
              </div>
            </div>
            <div className="tele-bars">
              <div className="bar-row">
                <span className={s.drs ? 'drs-on' : ''}>{s.drs ? 'DRS OPEN' : 'ERS'}</span>
                <div className="bar-track"><i style={{ width: `${s.ers}%`, background: '#22c55e' }} /></div>
                <small>{Math.round(s.ers)}%</small>
              </div>
              <div className="bar-row">
                <span style={{ color: COMPOUND_COLOR[s.compound] }}>TYRE ({s.compound})</span>
                <div className="bar-track"><i style={{ width: `${s.tyre}%`, background: s.tyre < 35 ? '#ef4444' : '#38bdf8' }} /></div>
                <small>{Math.round(s.tyre)}%</small>
              </div>
              {s.wingDmg > 0.05 && (
                <div className="bar-row">
                  <span style={{ color: '#f97316' }}>WING DMG</span>
                  <div className="bar-track"><i style={{ width: `${Math.round(s.wingDmg * 100)}%`, background: '#f97316' }} /></div>
                  <small>{Math.round(s.wingDmg * 100)}%</small>
                </div>
              )}
            </div>
          </div>

          {/* Mobile Touch Controls */}
          <div className="touch-pad left">
            <button
              onPointerDown={() => { touchInput.left = true; }}
              onPointerUp={() => { touchInput.left = false; }}
              onPointerLeave={() => { touchInput.left = false; }}
            >◀</button>
            <button
              onPointerDown={() => { touchInput.right = true; }}
              onPointerUp={() => { touchInput.right = false; }}
              onPointerLeave={() => { touchInput.right = false; }}
            >▶</button>
          </div>
          <div className="touch-pad right">
            <button
              className="brk"
              onPointerDown={() => { touchInput.brake = true; }}
              onPointerUp={() => { touchInput.brake = false; }}
              onPointerLeave={() => { touchInput.brake = false; }}
            >BRK</button>
            <button
              className="gas"
              onPointerDown={() => { touchInput.gas = true; }}
              onPointerUp={() => { touchInput.gas = false; }}
              onPointerLeave={() => { touchInput.gas = false; }}
            >GAS</button>
          </div>
        </>
      )}

      {/* START MENU MODAL */}
      {s.phase === 'menu' && (
        <div className="modal-bg">
          <div className="modal-panel">
            <div className="m-head">
              <div>
                <div className="m-kicker">REACT THREE FIBER · DREI · RAPIER PHYSICS</div>
                <h1 className="m-title">APEX <span>F1</span></h1>
                <p className="m-sub">1:1 OpenF1 circuits · OSM cities · 22 cars · Live pit stops &amp; VSC</p>
              </div>
              <div className="cr-badge">{s.career.credits} CR</div>
            </div>

            <div className="m-tabs">
              {(['race', 'season', 'garage'] as const).map((t) => (
                <button key={t} className={`m-tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
                  {t.toUpperCase()}
                </button>
              ))}
            </div>

            {tab === 'race' && (
              <>
                <div className="m-label">SELECT CIRCUIT (1:1 REAL SCALE)</div>
                <div className="grid-4">
                  {(Object.keys(CIRCUITS) as CircuitSlug[]).map((slug) => (
                    <button
                      key={slug}
                      className={`pick-card ${s.circuit === slug ? 'active-red' : ''}`}
                      onClick={() => s.setCircuit(slug)}
                    >
                      <strong>{CIRCUITS[slug].name}</strong>
                      <span>{CIRCUITS[slug].subtitle}</span>
                    </button>
                  ))}
                </div>

                <div className="m-label">CHOOSE YOUR 2026 TEAM</div>
                <div className="grid-5">
                  {PICK_TEAMS.map((t) => (
                    <button
                      key={t.code}
                      className={`pick-card ${s.teamCode === t.code ? 'active' : ''}`}
                      onClick={() => s.setTeam(t.code)}
                    >
                      <span className="swatch" style={{ background: t.color }} />
                      <strong>{t.name}</strong>
                    </button>
                  ))}
                </div>

                <div className="m-label">WEATHER &amp; LIGHTING</div>
                <div className="grid-4">
                  {(['day', 'sunset', 'night', 'storm'] as ThemeMode[]).map((w) => (
                    <button
                      key={w}
                      className={`pick-pill ${s.theme === w ? 'active' : ''}`}
                      onClick={() => s.setTheme(w)}
                    >
                      {w.toUpperCase()}
                    </button>
                  ))}
                </div>

                <div className="m-label">DRIVING ASSISTS</div>
                <div className="grid-4">
                  {([
                    ['abs', 'ABS'],
                    ['tc', 'TRACTION'],
                    ['steer', 'STEERING'],
                    ['autoGear', 'AUTO GEARS'],
                  ] as const).map(([k, lbl]) => (
                    <button
                      key={k}
                      className={`pick-pill ${s.assists[k] ? 'active' : ''}`}
                      onClick={() => s.toggleAssist(k)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </>
            )}

            {tab === 'season' && (
              <div className="season-box">
                <div className="m-label">4-ROUND CHAMPIONSHIP · ROUND {(s.career.seasonRound % 4) + 1}/4</div>
                <div className="grid-4">
                  {SEASON_ROUNDS.map((slug, idx) => (
                    <div key={slug} className={`pick-card ${idx === s.career.seasonRound % 4 ? 'active-red' : ''}`}>
                      <strong>R{idx + 1} · {CIRCUITS[slug].name}</strong>
                      <span>{s.career.pb[slug] ? formatTime(s.career.pb[slug]!) : 'NO PB'}</span>
                    </div>
                  ))}
                </div>
                <p className="m-sub" style={{ marginTop: 10 }}>
                  Championship Points: <strong>{s.career.seasonPts.YOU || 0} PTS</strong>
                </p>
              </div>
            )}

            {tab === 'garage' && (
              <div className="grid-2">
                {([
                  ['aero', 'AERO DOWNFORCE', '+cornering grip'],
                  ['engine', 'V6 HYBRID / ERS', '+top speed & accel'],
                  ['brakes', 'CARBON BRAKES', '+braking power'],
                  ['tyres', 'TYRE LIFE', '-tyre degradation'],
                ] as const).map(([k, name, desc]) => {
                  const lvl = s.career.up[k];
                  const cost = 120 + lvl * 90;
                  return (
                    <div key={k} className="upg-box">
                      <div className="upg-top"><strong>{name}</strong><span>LV {lvl}/5</span></div>
                      <small>{desc}</small>
                      <button
                        className="pick-pill active"
                        disabled={lvl >= 5 || s.career.credits < cost}
                        onClick={() => s.buyUpgrade(k)}
                      >
                        {lvl >= 5 ? 'MAXED' : `UPGRADE · ${cost} CR`}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="cta-bar">
              <button className="cta-main" onClick={() => s.startSession({ quali: false })}>
                START 3-LAP GRAND PRIX
              </button>
              <button className="cta-sec" onClick={() => s.startSession({ quali: true })}>
                1-LAP QUALI
              </button>
              <button className="cta-sec" onClick={() => s.startSession({ season: true })}>
                SEASON R{(s.career.seasonRound % 4) + 1}
              </button>
            </div>
            <div className="m-keys">
              WASD / Arrows drive · Space DRS/ERS · C camera · B box · L pit limiter · Q/E gears · R reset
            </div>
          </div>
        </div>
      )}

      {/* FINISH OVERLAY */}
      {s.phase === 'finished' && (
        <div className="modal-bg">
          <div className="modal-panel finish-panel">
            <div className="m-kicker">CHEQUERED FLAG · {CIRCUITS[s.circuit].name}</div>
            <div className="fin-pos">P{s.playerPos}</div>
            <div className="grid-3">
              <div className="stat-card"><span>TOTAL TIME</span><strong>{formatTime(s.raceTime + s.penaltySec)}{s.penaltySec ? ` (+${s.penaltySec}s)` : ''}</strong></div>
              <div className="stat-card"><span>BEST LAP</span><strong>{s.bestLap ? formatTime(s.bestLap) : '--:--.---'}</strong></div>
              <div className="stat-card"><span>TOP SPEED</span><strong>{s.topSpeed} KM/H</strong></div>
            </div>
            <div className="cta-bar">
              <button className="cta-main" onClick={() => s.startSession({ quali: false })}>RACE AGAIN</button>
              <button className="cta-sec" onClick={() => s.backToMenu()}>MAIN MENU</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
