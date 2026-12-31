/**
 * Stylesheet for the Coral Bricks settings page and Models-page card.
 *
 * Every selector is scoped under a `cb-` class and colours come from the
 * host's `--dsw-alias-*` theme tokens, so the page follows light/dark themes.
 * Returned as a string so importing this module has no DOM side effect.
 *
 * @module dsh-coralbricks-provider/client/styles
 */

export const PAGE_CSS_ID = 'dsh-coralbricks-provider/settings.css'

export const PAGE_CSS = `
.cb-section{max-width:720px;margin-bottom:-24px;color:var(--dsw-alias-label-primary);flex-direction:column;gap:14px;display:flex;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}
.cb-title{margin:0;font-size:16px;font-weight:500;line-height:24px;letter-spacing:-.01em}
.cb-subtitle{margin:4px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.cb-card{background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-1));border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2));border-radius:var(--dsw-radius-lg,20px);padding:16px;display:flex;flex-direction:column;gap:10px}
.cb-cardTitle{margin:0;font-size:14px;font-weight:500;line-height:22px}
.cb-row{display:flex;align-items:center;gap:8px;min-width:0}
.cb-rowBetween{justify-content:space-between}
.cb-grow{flex:1;min-width:0}
.cb-label{font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-secondary)}
.cb-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.cb-input{box-sizing:border-box;height:32px;width:100%;padding:0 10px;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;outline:none}
.cb-input:focus-visible{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 var(--dsw-focus-ring-width,2px) var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.cb-input[aria-invalid="true"]{border-color:var(--dsw-alias-state-error-primary)}
.cb-input:disabled{opacity:.6;cursor:not-allowed}
.cb-button{box-sizing:border-box;height:30px;padding:0 12px;border-radius:var(--dsw-radius-sm,8px);border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap}
.cb-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.cb-button:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.cb-button:disabled{opacity:.5;cursor:not-allowed}
.cb-buttonPrimary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff)}
.cb-buttonPrimary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary))}
.cb-buttonDanger{color:var(--dsw-alias-state-error-primary)}
.cb-dot{display:inline-block;width:8px;height:8px;border-radius:50%;flex:none}
.cb-dotOk{background:var(--dsw-alias-state-success-primary)}
.cb-dotMissing{background:var(--dsw-alias-state-error-primary)}
.cb-dotUnknown{background:var(--dsw-alias-state-warn-primary)}
.cb-error{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary)}
.cb-success{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-success-primary)}
.cb-warn{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary))}
.cb-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.cb-models{display:flex;flex-direction:column;max-height:420px;overflow:auto;border-top:.5px solid var(--dsw-alias-border-l2)}
.cb-modelRow{display:grid;grid-template-columns:20px minmax(0,1fr) 150px 110px;align-items:center;gap:10px;padding:8px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.cb-modelRow:last-child{border-bottom:none}
.cb-modelMain{display:flex;flex-direction:column;min-width:0;gap:2px}
.cb-modelId{overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}
.cb-modelMeta{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cb-check{width:14px;height:14px;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.cb-footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cb-footer .cb-grow{flex:1}
.cb-balance{font-size:20px;font-weight:500;line-height:28px;font-variant-numeric:tabular-nums}
.cb-grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.cb-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.cb-cardWrap{display:flex;flex-direction:column;gap:8px}
.cb-accountRow{display:flex;flex-direction:column;gap:10px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-2)}
@media (max-width:560px){.cb-modelRow{grid-template-columns:20px minmax(0,1fr);}.cb-modelRow .cb-input{grid-column:2;}.cb-grid2{grid-template-columns:1fr}}
`
