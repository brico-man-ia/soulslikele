import { getBossLocale, t } from './i18n';
import { formatTime, PUBLIC_GAME_URL } from './soulsle';
import type { DailyState } from './types';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Generates a vertical 1080x1920 (9:16) dark-fantasy Story PNG ready for Instagram Stories.
 */
export async function generateStoryCardBlob(state: DailyState): Promise<Blob> {
  const width = 1080;
  const height = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  const keyAttempt =
    state.attempts.find((a) => a.victory) ?? state.attempts[state.attempts.length - 1];
  const isNoHit = Boolean(state.won && keyAttempt?.noHit);
  const bestDamage = state.attempts.reduce(
    (max, a) => Math.max(max, a.bossDamagePercent),
    0
  );

  // 1. Deep dark-fantasy background gradient
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#0d0b12');
  bg.addColorStop(0.45, state.won ? '#191216' : '#1a0c10');
  bg.addColorStop(1, '#09080c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Radial ember glow behind title
  const glow = ctx.createRadialGradient(width / 2, 460, 40, width / 2, 460, 520);
  if (state.won) {
    glow.addColorStop(0, 'rgba(212, 175, 55, 0.28)');
    glow.addColorStop(1, 'rgba(212, 175, 55, 0)');
  } else {
    glow.addColorStop(0, 'rgba(185, 35, 35, 0.28)');
    glow.addColorStop(1, 'rgba(185, 35, 35, 0)');
  }
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Subtle floating ember specks
  for (let i = 0; i < 42; i++) {
    const px = ((i * 197 + 83) % (width - 80)) + 40;
    const py = ((i * 313 + 127) % (height - 120)) + 60;
    const rad = (i % 3) + 1.5;
    ctx.fillStyle =
      i % 2 === 0 ? 'rgba(255, 180, 70, 0.35)' : 'rgba(220, 120, 60, 0.22)';
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Outer gothic frame
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.35)';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 56, 72, width - 112, height - 144, 18);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(212, 175, 55, 0.14)';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, 72, 88, width - 144, height - 176, 12);
  ctx.stroke();

  // Header eyebrow
  ctx.textAlign = 'center';
  ctx.fillStyle = '#c8b48a';
  ctx.font = '700 32px Cinzel, Georgia, serif';
  ctx.fillText(`SOULSLIKELE #${state.dayNumber} · ${state.dateKey}`, width / 2, 210);

  // Ornamental divider
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.5)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(260, 246);
  ctx.lineTo(width - 260, 246);
  ctx.stroke();

  const s = t();
  const bossName = getBossLocale(state.bossId).name;

  // Dramatic verdict title
  ctx.fillStyle = state.won ? '#f2cf66' : '#d93838';
  ctx.font = '900 72px Cinzel, Georgia, serif';
  ctx.fillText(
    state.won ? s.resultVictoryTitle : s.resultDefeatTitle,
    width / 2,
    368
  );

  // Subtitle / Hook
  ctx.fillStyle = '#e5dcc5';
  ctx.font = '600 34px Inter, sans-serif';
  ctx.fillText(
    state.won ? s.storySubtitleWin : s.storySubtitleLoss,
    width / 2,
    438
  );

  // Boss Name
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 50px Cinzel, Georgia, serif';
  ctx.fillText(bossName.toUpperCase(), width / 2, 540);

  // Prestigious NO-HIT chip if earned
  let nextY = 615;
  if (isNoHit) {
    const chipW = 580;
    const chipH = 68;
    const chipX = (width - chipW) / 2;
    const chipY = 582;

    const chipGrad = ctx.createLinearGradient(chipX, chipY, chipX + chipW, chipY + chipH);
    chipGrad.addColorStop(0, 'rgba(212, 175, 55, 0.36)');
    chipGrad.addColorStop(1, 'rgba(130, 86, 16, 0.65)');
    ctx.fillStyle = chipGrad;
    drawRoundedRect(ctx, chipX, chipY, chipW, chipH, 34);
    ctx.fill();

    ctx.strokeStyle = '#ffe070';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = '#fff3c4';
    ctx.font = '700 28px Cinzel, Georgia, serif';
    ctx.fillText(s.noHitChip, width / 2, chipY + 44);
    nextY = 700;
  }

  // Stats cards row (4 boxes)
  const statBoxes = [
    {
      label: s.statAttempts.toUpperCase(),
      value: state.won
        ? `${state.attempts.length}/${state.maxAttempts}`
        : `X/${state.maxAttempts}`,
    },
    { label: s.statBestDmg.toUpperCase(), value: `${bestDamage}%` },
    {
      label: s.statTime.toUpperCase(),
      value: keyAttempt ? formatTime(keyAttempt.durationSec) : '00:00',
    },
    {
      label: s.statEstus.toUpperCase(),
      value: keyAttempt ? `${keyAttempt.estusLeft}/5` : '0/5',
    },
  ];

  const boxGap = 20;
  const totalBoxW = width - 200;
  const boxW = (totalBoxW - boxGap * 3) / 4;
  const boxH = 136;
  const boxStartX = 100;

  for (let i = 0; i < statBoxes.length; i++) {
    const bx = boxStartX + i * (boxW + boxGap);
    ctx.fillStyle = 'rgba(26, 22, 32, 0.85)';
    drawRoundedRect(ctx, bx, nextY, boxW, boxH, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(212, 175, 55, 0.28)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#f5e7c4';
    ctx.font = '700 40px Cinzel, Georgia, serif';
    ctx.fillText(statBoxes[i].value, bx + boxW / 2, nextY + 66);

    ctx.fillStyle = '#9f9482';
    ctx.font = '600 20px Inter, sans-serif';
    ctx.fillText(statBoxes[i].label, bx + boxW / 2, nextY + 108);
  }

  // Attempts breakdown panel
  const panelY = nextY + boxH + 54;
  const panelX = 100;
  const panelW = width - 200;
  const rowH = 106;
  const panelH = Math.max(220, 90 + state.attempts.length * rowH);

  ctx.fillStyle = 'rgba(16, 14, 22, 0.88)';
  drawRoundedRect(ctx, panelX, panelY, panelW, panelH, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(168, 152, 120, 0.28)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#c8b48a';
  ctx.font = '700 26px Cinzel, Georgia, serif';
  ctx.fillText(s.storyHistoryHeading, panelX + 38, panelY + 54);

  for (let i = 0; i < state.attempts.length; i++) {
    const att = state.attempts[i];
    const ry = panelY + 96 + i * rowH;

    // Attempt number + icon
    ctx.textAlign = 'left';
    ctx.fillStyle = att.victory ? '#f2cf66' : '#d8cfc0';
    ctx.font = '700 30px Inter, sans-serif';
    ctx.fillText(
      `${att.victory ? '🏆' : '💀'} ${s.storyAttemptLabel(att.attemptNumber)}`,
      panelX + 38,
      ry + 36
    );

    // Damage percent on right
    ctx.textAlign = 'right';
    ctx.fillStyle = att.victory ? '#f2cf66' : '#e07b6b';
    ctx.font = '700 30px Inter, sans-serif';
    ctx.fillText(`${att.bossDamagePercent}%`, panelX + panelW - 38, ry + 36);

    // Visual HP damage progress bar
    const barX = panelX + 38;
    const barY = ry + 54;
    const barW = panelW - 76;
    const barH = 22;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
    drawRoundedRect(ctx, barX, barY, barW, barH, 6);
    ctx.fill();

    const fillW = Math.max(12, (barW * Math.min(100, att.bossDamagePercent)) / 100);
    const barGrad = ctx.createLinearGradient(barX, barY, barX + fillW, barY);
    if (att.victory) {
      barGrad.addColorStop(0, '#c89b2c');
      barGrad.addColorStop(1, '#ffe07d');
    } else {
      barGrad.addColorStop(0, '#7a1616');
      barGrad.addColorStop(1, '#cf3434');
    }
    ctx.fillStyle = barGrad;
    drawRoundedRect(ctx, barX, barY, fillW, barH, 6);
    ctx.fill();
  }

  // Footer CTA + Public Link
  const footerY = height - 210;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#c8b48a';
  ctx.font = '600 30px Inter, sans-serif';
  ctx.fillText(s.storyFooterCta, width / 2, footerY);

  const urlPillW = 760;
  const urlPillH = 68;
  const urlPillX = (width - urlPillW) / 2;
  const urlPillY = footerY + 26;
  ctx.fillStyle = 'rgba(212, 175, 55, 0.14)';
  drawRoundedRect(ctx, urlPillX, urlPillY, urlPillW, urlPillH, 34);
  ctx.fill();
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#f8ecd0';
  ctx.font = '600 28px Inter, sans-serif';
  ctx.fillText(PUBLIC_GAME_URL.replace(/^https?:\/\//, '').replace(/\/$/, ''), width / 2, urlPillY + 44);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to export story PNG'));
      }
    }, 'image/png');
  });
}
