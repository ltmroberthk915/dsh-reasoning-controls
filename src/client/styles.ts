/**
 * Stylesheet for the injected editor. Deliberately tiny
 * and self-contained: it is injected into the settings panel and must not
 * collide with the official Models page classes, so every selector is prefixed
 * `bre-`. Uses CSS variables for theme awareness where the host provides them.
 */

/** The stylesheet text, inserted once into <head> by the client apply(). */
export const STYLES = `
/* The injector's mount wrapper. It — not the editor inside it — is the item
   placed into the official row disclosure's repeat(auto-fit, minmax(160px,1fr))
   grid (context window and max tokens take two cells), so the span belongs
   here: on the editor itself it would target the wrapper's block box and be
   ignored, squeezing the block into one cell. */
.bre-effort-slot {
  grid-column: 1 / -1;
}
.bre-effort-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 8px 0 4px;
  padding: 10px 12px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  box-sizing: border-box;
}
.bre-effort-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.bre-effort-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
}
.bre-mode { width: 100%; box-sizing: border-box; min-width: 0; }
.bre-mode [role="tab"] { min-width: 0; padding-inline: 3px; }
.bre-effort-grid {
  /* Exactly two equal columns mirroring the official capacity pair the editor
     sits under; an odd row count leaves the last cell in the left column,
     so the left side carries the extra level. */
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 16px;
}
.bre-effort-row {
  display: grid;
  grid-template-columns: 20px 76px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.bre-effort-row input[type='checkbox'] {
  /* Bigger than the browser default (~13px): a tap/point target that does
     not require precision, in the theme accent when checked. */
  width: 18px;
  height: 18px;
  margin: 0;
  accent-color: var(--dsw-alias-brand-primary);
  cursor: pointer;
}
.bre-effort-level { color: var(--dsw-alias-label-tertiary); }
.bre-effort-wire {
  box-sizing: border-box;
  min-width: 0;
  height: 24px;
  padding: 0 6px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
}
.bre-effort-wire:focus {
  outline: none;
  border-color: var(--dsw-alias-brand-primary);
}
.bre-effort-empty { min-height: 24px; }
.bre-effort-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
.bre-effort-message { font-size: 12px; margin: 0; }
.bre-effort-message.bre-error { color: #c62828; }
.bre-effort-message.bre-info { color: var(--dsw-alias-link); }
.bre-effort-note { font-size: 11px; margin: 0; color: var(--dsw-alias-label-tertiary); }
/* ---- Input-modality section ---- */
.bre-modality {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.bre-modality-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.bre-modality-row input[type='checkbox'] {
  width: 18px;
  height: 18px;
  margin: 0;
  accent-color: var(--dsw-alias-brand-primary);
  cursor: pointer;
}
.bre-modality-clear { margin-left: auto; }
.bre-modality-note { font-size: 11px; margin: 0; color: var(--dsw-alias-label-tertiary); }
/* ---- Endpoint-compatibility controls ----
   Same shape as the official capacity fields the editor sits under: a caption
   above the control, the control capped at the official enum width (a field
   width dropdown reads as a text field the user is expected to fill), and a
   hint line beneath. Tokens are the official ones — the plugin's own --dsh-*
   names are defined nowhere in this app, so their light-mode literals used to
   render in both themes. */
.bre-compat {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.bre-compat-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.bre-compat-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.bre-compat-label {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}
.bre-compat-hint {
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.bre-select, .bre-text-input {
  box-sizing: border-box;
  width: 100%;
  max-width: 240px;
  height: 32px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 14px;
  line-height: 22px;
}
.bre-text-input::placeholder { color: var(--dsw-alias-label-dimmed); }
.bre-select:focus, .bre-text-input:focus {
  outline: none;
  border-color: var(--dsw-alias-brand-primary);
}
.bre-select:disabled, .bre-text-input:disabled { opacity: 0.6; cursor: default; }
.bre-select {
  cursor: pointer;
  /* The OS arrow sits flush against the right edge; the official select swaps
     it for the shared 12px chevron inset on the same right pad. Data-URI SVGs
     cannot resolve CSS variables, so the stroke is the caption gray both
     themes share. */
  appearance: none;
  padding-right: 32px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%2381858C' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 12px center;
  background-size: 12px 12px;
}
.bre-error { color: var(--dsw-alias-state-error-primary); }
/* ---- Zoned suggestion display ---- */
.bre-suggestion {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.bre-reference {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 14px;
  padding: 6px 8px;
  border: 1px dashed var(--dsw-alias-border-l3);
  border-radius: 6px;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
}
.bre-reference-title { font-weight: 600; }
.bre-reference-values { display: inline-flex; gap: 14px; }
/* Last row of the native model menu. Keep the range's 38px hit area in this row. */
.bre-slider-body { min-width: 0; flex: 0 0 auto; box-sizing: border-box; padding: 4px 8px; }
/* Put the temporary value on the roomier side of the thumb, inside the track. */
.bre-effort-preview {
  position: absolute;
  top: 50%;
  left: 12px;
  transform: translateY(-50%);
  pointer-events: none;
  overflow: hidden;
  max-width: calc(50% - 32px);
  text-overflow: ellipsis;
  white-space: nowrap;
  color: white;
  text-shadow: 0 1px 3px rgb(33 22 100 / 55%);
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
}
.bre-effort-slider[data-preview-end] .bre-effort-preview {
  left: auto;
  right: 12px;
  color: var(--dsw-alias-label-primary, #20232e);
  text-shadow: none;
}
.bre-effort {
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
  height: 32px;
  user-select: none;
  box-sizing: border-box;
}
.bre-effort-slider {
  --bre-size: 30px;
  --bre-duration: 84ms;
  --bre-ease: cubic-bezier(.18, .85, .32, 1);
  --bre-snap-ease: var(--bre-ease);
  --bre-fraction: var(--bre-position);
  --bre-stop: calc(var(--bre-size) / 2 + (100% - var(--bre-size)) * var(--bre-fraction));
  position: relative;
  width: 100%;
  height: 26px;
  flex: 1 1 auto;
  border-radius: 999px;
  isolation: isolate;
}
.bre-effort-slider[data-pointer] {
  --bre-duration: var(--bre-release, 68ms);
  --bre-snap-ease: cubic-bezier(.12, .92, .22, 1);
}
.bre-effort-track, .bre-effort-fx {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: inherit;
  pointer-events: none;
}
.bre-effort-track {
  appearance: none;
  width: 100%;
  height: 100%;
  border: 0;
  margin: 0;
  padding: 0;
  outline: none;
  background: #e7e8f1;
  box-shadow: inset 0 0 0 1px rgb(57 57 98 / 5%);
}
body[data-ds-dark-theme] .bre-effort-track { background: #48464f; }
.bre-effort-fx {
  background:
    radial-gradient(ellipse 39% 148% at 58% 110%, #c5a2ff 0%, #a17dff 38%, transparent 78%),
    linear-gradient(109deg, #4077fa 0%, #5d56ed 29%, #7659f5 66%, #7363ff 100%);
  clip-path: inset(0 calc(100% - var(--bre-stop)) 0 0);
  transition: clip-path var(--bre-duration) var(--bre-snap-ease);
}
.bre-effort-slider[data-top] .bre-effort-fx { filter: saturate(1.08); }
.bre-effort-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
}
.bre-effort-flare {
  position: absolute;
  top: 0;
  bottom: 0;
  left: var(--bre-stop);
  width: 38px;
  transform: translateX(-100%);
  transition: left var(--bre-duration) var(--bre-snap-ease);
  background: linear-gradient(90deg, transparent, rgb(245 220 255 / 24%));
}
.bre-effort-knob {
  position: absolute;
  top: 50%;
  left: var(--bre-stop);
  width: var(--bre-size);
  height: var(--bre-size);
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 4px rgb(26 19 76 / 22%), 0 0 0 1px rgb(29 27 70 / 5%);
  transform: translate(-50%, -50%);
  transition: left var(--bre-duration) var(--bre-snap-ease), transform 56ms var(--bre-ease);
  pointer-events: none;
}
.bre-effort-input {
  position: absolute;
  z-index: 1;
  inset: -6px 0;
  width: 100%;
  height: calc(100% + 12px);
  margin: 0;
  opacity: 0;
  cursor: grab;
  touch-action: none;
}
.bre-effort-input:active { cursor: grabbing; }
.bre-effort-track:focus-visible ~ .bre-effort-knob,
.bre-effort-slider:not([data-pointer]) .bre-effort-input:focus-visible + .bre-effort-knob {
  outline: 2px solid var(--dsw-static-blue-400, #906fff);
  outline-offset: 2px;
}
.bre-effort.is-dragging .bre-effort-slider { --bre-fraction: var(--bre-pointer, var(--bre-position)); }
.bre-effort.is-dragging .bre-effort-fx,
.bre-effort.is-dragging .bre-effort-flare { transition: none; }
.bre-effort.is-dragging .bre-effort-knob {
  transform: translate(-50%, -50%) scale(1.045);
  transition: none;
}
.bre-effort.is-error .bre-effort-slider {
  outline: 1px solid var(--dsw-alias-state-error-secondary);
  outline-offset: 2px;
}
.bre-effort.is-busy { opacity: .72; }
/* upstream re-model-error: the directory/store error line under the row */
.bre-model-error {
  margin: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  color: var(--dsw-alias-state-error-primary, #c83e4d);
  background: var(--dsw-alias-state-error-tertiary, rgba(220,55,70,.08));
  font-size: 11px;
}
@media (prefers-reduced-motion: reduce) {
  .bre-effort-knob, .bre-effort-fx, .bre-effort-flare { transition: none; }
  .bre-effort.is-dragging .bre-effort-knob { transform: translate(-50%, -50%); }
}
@media (forced-colors: active) {
  .bre-effort-track { border: 1px solid CanvasText; }
  .bre-effort-fx { background: Highlight; forced-color-adjust: none; }
  .bre-effort-canvas, .bre-effort-flare { display: none; }
  .bre-effort-preview { color: HighlightText; forced-color-adjust: none; }
  .bre-effort-slider[data-preview-end] .bre-effort-preview { color: CanvasText; }
  .bre-effort-knob { background: ButtonFace; border: 1px solid ButtonText; }
}
/* Models footer */
.bre-slider-setting {
  padding: 0 14px;
  border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2));
  border-radius: 12px;
  background: transparent;
}
.bre-slider-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 16px 0;
}
.bre-slider-setting-copy { min-width: 0; }
.bre-slider-setting-title {
  color: var(--dsw-alias-label-primary, #15171b);
  font-size: 14px;
  font-weight: 400;
  line-height: 22px;
}
.bre-slider-setting-description {
  margin-top: 3px;
  color: var(--dsw-alias-label-tertiary, #9296a0);
  font-size: 12px;
  line-height: 18px;
}
/* The collapsed card should not create an extra flex gap. */
.bre-headers-host {
  display: none;
}
.bre-headers-host[data-edit="1"] {
  display: block;
}
.bre-headers {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* The card lays its own children out with a 12px gap and no dividers; this
     section is an addition to that column, so it separates itself the same way
     the host separates card sections — a hairline on the card's own stroke. */
  border-top: 1px solid var(--dsw-alias-border-l2, #0000001a);
  padding-top: 12px;

}
/* The collapsed heading is the section's identity while the card is being
   edited: title, configured count, and the › that opens the details. */
.bre-headers-disclosure {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.bre-headers-disclosure:hover .bre-effort-title {
  color: var(--dsw-alias-label-secondary, #61666b);
}
.bre-headers-chevron {
  margin-left: auto;
  padding-right: 2px;
  color: var(--dsw-alias-label-tertiary, #81858c);
  font-size: 14px;
  line-height: 1;
  transition: transform 150ms ease;
}
.bre-headers[data-open="1"] .bre-headers-chevron { transform: rotate(90deg); }
/* How many entries are configured — the one fact worth showing while closed. */
.bre-headers-count {
  min-width: 16px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--dsw-alias-interactive-bg-hover, #2631480f);
  color: var(--dsw-alias-label-secondary, #61666b);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
}
.bre-headers-edit, .bre-headers-rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.bre-headers-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.bre-headers-name { flex: 1 1 40%; min-width: 0; }
.bre-headers-value { flex: 1 1 60%; min-width: 0; }
.bre-headers-rows .bre-headers-name {
  color: var(--dsw-alias-label-secondary, #61666b);
  font-size: 12px;
  word-break: break-all;
}
.bre-headers-masked {
  color: var(--dsw-alias-label-tertiary, #81858c);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  letter-spacing: 1px;
}

/* Status copy and the coexistence warnings, on the host's own state colours. */
.bre-headers .bre-effort-note.bre-warn { color: var(--dsw-alias-state-warn-label, #dd8629); }
.bre-headers .bre-effort-message.bre-success { color: var(--dsw-alias-state-success-primary, #22c55e); }
.bre-headers .bre-effort-message.bre-error { color: var(--dsw-alias-state-error-primary, #ec1313); }
`
