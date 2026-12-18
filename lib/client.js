/**
 * @deepseek-ai/dsh-skill-map — browser half.
 *
 * Plain CommonJS bundle consumed by the client module table
 * (`window.__ModuleLoader__`), so no build step and no dependency on any
 * @deepseek-ai client package: React comes from the shared table, everything
 * else is DOM.
 *
 * It contributes two things:
 *   - a `main` slot panel (`key: "skill-map"`), and
 *   - the matching `sidebar.panellist` entry whose id selects that panel.
 *
 * Data is served by the node half at GET /skill-map/catalog.json, so the panel
 * works without a Session binding and needs no Remote service.
 */
window.__ModuleLoader__.load({
  id: 'dsh-skill-map',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement

    /** Main-panel key; the sidebar entry's `id` selects this same key. */
    const PANEL_ID = 'skill-map'
    /** Shown in the header so a stale cached bundle is obvious at a glance. */
    const VERSION = '0.6.0'
    /** Node half's route (see lib/index.js). */
    const CATALOG_URL = '/skill-map/catalog.json'
    const DETAIL_URL = '/skill-map/skill'
    const TAGS_URL = '/skill-map/tags'
    const SUMMARY_URL = '/skill-map/summary'
    const GENERATE_URL = '/skill-map/summary/generate'
    const SAVE_URL = '/skill-map/skill/save'
    const HISTORY_URL = '/skill-map/skill/history'
    const RESTORE_URL = '/skill-map/skill/restore'
    const INSTALL_URL = '/skill-map/install'
    const INSTALL_PREVIEW_URL = '/skill-map/install/preview'
    const INSTALL_OPTIONS_URL = '/skill-map/install/options'
    const SOURCE_GITHUB = 'github'
    const SOURCE_ZIP = 'zip'
    /** Header the node half requires on every write (see writeGuard in lib/index.js). */
    const CSRF_HEADER = 'x-dsh-skill-map'
    /** Must match TAG_CATEGORIES in lib/tags.js. */
    const TAG_CATEGORIES = ['文档处理', '前端设计', '后端与运维', '数据分析', '科研检索', '内容创作', '编码协作', '工具集成', '安全审计', '其他']
    /** Refresh cadence for the open panel, in ms. */
    const REFRESH_MS = 20000
    /** Manual refresh cooldown, in ms: swallows double-clicks and burst reloads. */
    const RELOAD_COOLDOWN_MS = 500
    /** Rows rendered per page inside one expanded root. */
    const PAGE_SIZE = 30

    /** Slot service only: both seats are slot registrations. */
    const inject = ['slots']

    const CSS = `
.dsh-skills-panel { box-sizing: border-box; height: 100%; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.dsh-skills-headbar { flex: none; display: flex; flex-direction: column; gap: 10px; padding: 18px 26px 12px; border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent); }
.dsh-skills-body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: 16px; overflow-y: auto; overflow-x: hidden; padding: 14px 26px 40px; overscroll-behavior: contain; }
.dsh-skills-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px 14px; }
.dsh-skills-title { font-size: 17px; font-weight: 600; letter-spacing: .1px; }
.dsh-skills-ver { font-size: 11px; font-weight: 400; opacity: .42; font-variant-numeric: tabular-nums; }
.dsh-skills-count { font-size: 12px; opacity: .62; font-variant-numeric: tabular-nums; }
.dsh-skills-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dsh-skills-input { flex: 1 1 220px; min-width: 160px; padding: 6px 10px; font: inherit; font-size: 13px; color: inherit; background: color-mix(in srgb, currentColor 5%, transparent); border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 7px; outline: none; }
.dsh-skills-input:focus { border-color: color-mix(in srgb, currentColor 34%, transparent); }
.dsh-skills-btn { padding: 6px 11px; font: inherit; font-size: 12.5px; color: inherit; background: color-mix(in srgb, currentColor 7%, transparent); border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 7px; cursor: pointer; }
    .dsh-skills-btn:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
    .dsh-skills-btn[disabled] { opacity: .45; cursor: default; }
    .dsh-skills-toggle { margin-left: auto; padding: 3px 11px; font: inherit; font-size: 12px; color: inherit; background: color-mix(in srgb, currentColor 8%, transparent); border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 999px; cursor: pointer; }
    .dsh-skills-toggle:hover { background: color-mix(in srgb, currentColor 14%, transparent); }
    .dsh-skills-root[data-open="0"] .dsh-skills-root-head { border-bottom: none; }
.dsh-skills-note { font-size: 12px; opacity: .6; line-height: 1.5; }
.dsh-skills-error { font-size: 12.5px; color: #c0392b; white-space: pre-wrap; }
.dsh-skills-root { flex: 0 0 auto; border: 1px solid color-mix(in srgb, currentColor 13%, transparent); border-radius: 11px; overflow: hidden; }
.dsh-skills-root-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 11px 14px; background: color-mix(in srgb, currentColor 4%, transparent); border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent); }
.dsh-skills-rank { font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; padding: 2px 7px; border-radius: 999px; background: color-mix(in srgb, currentColor 12%, transparent); }
.dsh-skills-root-name { font-size: 13px; font-weight: 600; }
.dsh-skills-path { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; opacity: .58; word-break: break-all; flex: 1 1 100%; }
.dsh-skills-empty { padding: 12px 14px; font-size: 12.5px; opacity: .55; }
.dsh-skills-row { display: flex; gap: 10px; padding: 9px 14px; border-top: 1px solid color-mix(in srgb, currentColor 7%, transparent); align-items: flex-start; }
.dsh-skills-row:first-child { border-top: none; }
.dsh-skills-row-name { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; font-weight: 600; white-space: nowrap; }
.dsh-skills-row-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.dsh-skills-desc { font-size: 12.5px; line-height: 1.5; opacity: .78; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.dsh-skills-pill { flex: none; margin-top: 1px; font-size: 10.5px; padding: 1px 7px; border-radius: 999px; border: 1px solid currentColor; opacity: .85; white-space: nowrap; }
.dsh-skills-pill.active { color: #1f9d55; }
.dsh-skills-pill.shadowed { color: #b7791f; }
.dsh-skills-pill.invalid { color: #c0392b; }
.dsh-skills-meta { font-size: 11px; opacity: .55; word-break: break-all; }
.dsh-skills-spin { display: inline-block; width: 10px; height: 10px; margin-right: 6px; border: 1.5px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: dsh-skills-spin .8s linear infinite; vertical-align: -1px; }
@keyframes dsh-skills-spin { to { transform: rotate(360deg); } }
.dsh-skills-row.clickable { cursor: pointer; }
.dsh-skills-row.clickable:hover { background: color-mix(in srgb, currentColor 4%, transparent); }
.dsh-skills-row.clickable:focus-visible { outline: 1.5px solid color-mix(in srgb, currentColor 40%, transparent); outline-offset: -2px; }
.dsh-skills-taglist { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
.dsh-skills-tag { font-size: 10.5px; padding: 1px 7px; border-radius: 999px; border: 1px solid color-mix(in srgb, currentColor 17%, transparent); background: color-mix(in srgb, currentColor 5%, transparent); opacity: .85; white-space: nowrap; }
.dsh-skills-tag.manual { border-style: dashed; }
.dsh-skills-tagflag { font-size: 10px; padding: 1px 6px; border-radius: 999px; border: 1px dashed color-mix(in srgb, currentColor 34%, transparent); opacity: .62; white-space: nowrap; }
.dsh-skills-detail { display: flex; flex-direction: column; gap: 16px; }
.dsh-skills-sec { flex: 0 0 auto; box-sizing: border-box; border: 1px solid color-mix(in srgb, currentColor 13%, transparent); border-radius: 11px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.dsh-skills-sec-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dsh-skills-sec-title { font-size: 13px; font-weight: 600; }
.dsh-skills-kv { display: grid; grid-template-columns: 68px minmax(0, 1fr); gap: 4px 10px; font-size: 12px; }
.dsh-skills-k { opacity: .55; }
.dsh-skills-v { word-break: break-all; opacity: .85; }
.dsh-skills-sub { font-size: 12.5px; line-height: 1.55; opacity: .8; white-space: pre-wrap; }
.dsh-skills-pre { box-sizing: border-box; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.55; padding: 12px 14px; border-radius: 9px; background: color-mix(in srgb, currentColor 4%, transparent); border: 1px solid color-mix(in srgb, currentColor 11%, transparent); max-height: 420px; overflow: auto; margin: 0; opacity: .9; }
.dsh-skills-textarea { box-sizing: border-box; width: 100%; min-height: 150px; resize: vertical; padding: 9px 11px; font: inherit; font-size: 12.5px; line-height: 1.6; color: inherit; background: color-mix(in srgb, currentColor 4%, transparent); border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 8px; outline: none; }
.dsh-skills-textarea:focus { border-color: color-mix(in srgb, currentColor 34%, transparent); }
.dsh-skills-tagbtn { padding: 3px 10px; font: inherit; font-size: 12px; color: inherit; background: transparent; border: 1px solid color-mix(in srgb, currentColor 18%, transparent); border-radius: 999px; cursor: pointer; opacity: .72; }
.dsh-skills-tagbtn[aria-pressed="true"] { background: color-mix(in srgb, currentColor 13%, transparent); border-color: color-mix(in srgb, currentColor 34%, transparent); opacity: 1; font-weight: 600; }
.dsh-skills-ok { font-size: 12px; color: #1f9d55; }
.dsh-skills-warn { font-size: 12px; color: #b7791f; }
.dsh-skills-badge { font-size: 10.5px; padding: 1px 7px; border-radius: 999px; border: 1px solid #b7791f; color: #b7791f; white-space: nowrap; }
.dsh-skills-badge.neutral { border-color: color-mix(in srgb, currentColor 26%, transparent); color: inherit; opacity: .62; }
.dsh-skills-form { display: flex; flex-direction: column; gap: 10px; }
.dsh-skills-field { display: flex; flex-direction: column; gap: 4px; }
.dsh-skills-label { font-size: 12px; opacity: .62; }
.dsh-skills-check { display: flex; align-items: center; gap: 6px; font-size: 12.5px; opacity: .85; cursor: pointer; }
.dsh-skills-histrow { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 0; border-top: 1px solid color-mix(in srgb, currentColor 7%, transparent); }
.dsh-skills-histrow:first-of-type { border-top: none; }
.dsh-skills-histmain { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; min-width: 0; }
.dsh-skills-histtime { font-size: 12px; font-variant-numeric: tabular-nums; }
.dsh-skills-diffwrap { display: flex; flex-direction: column; gap: 6px; }
.dsh-skills-diff { max-height: 360px; opacity: 1; }
.dsh-skills-diffline { display: block; white-space: pre-wrap; word-break: break-word; padding: 0 4px; border-radius: 3px; }
.dsh-skills-diffline.add { color: #1f9d55; background: color-mix(in srgb, #1f9d55 12%, transparent); }
.dsh-skills-diffline.del { color: #c0392b; background: color-mix(in srgb, #c0392b 10%, transparent); }
.dsh-skills-diffline.eq { opacity: .62; }
.dsh-skills-install { gap: 10px; }
.dsh-skills-install-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dsh-skills-install-row .dsh-skills-input { flex: 1 1 260px; }
.dsh-skills-file { font: inherit; font-size: 12.5px; max-width: 100%; }
.dsh-skills-installlist { display: flex; flex-direction: column; gap: 6px; }
.dsh-skills-installitem { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; border: 1px solid color-mix(in srgb, currentColor 11%, transparent); border-radius: 8px; }
.dsh-skills-installitem-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 200px; }

/* ---- 0.6.0 polish: shared accent palette, stats chips, search field, peers banner ---- */
.dsh-skills-panel { --dsh-sk-blue: #4d6bfe; --dsh-sk-green: #1f9d55; --dsh-sk-amber: #b7791f; --dsh-sk-red: #c0392b; --dsh-sk-violet: #8b5cf6; }
.dsh-skills-headbar { gap: 12px; padding: 20px clamp(18px, 3vw, 30px) 14px; border-bottom-color: color-mix(in srgb, currentColor 8%, transparent); }
.dsh-skills-body { gap: 14px; padding: 16px clamp(18px, 3vw, 30px) 44px; }
.dsh-skills-headbar > *, .dsh-skills-body > * { width: 100%; max-width: 1120px; margin-left: auto; margin-right: auto; }
.dsh-skills-head { align-items: center; gap: 8px 14px; }
.dsh-skills-title-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dsh-skills-title { font-size: 19px; font-weight: 650; letter-spacing: .2px; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-skills-ver { font-size: 10.5px; font-weight: 500; font-variant-numeric: tabular-nums; padding: 1px 7px; border-radius: 999px; border: 1px solid color-mix(in srgb, currentColor 13%, transparent); opacity: .5; }
.dsh-skills-stats { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.dsh-skills-stat { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; line-height: 1.7; font-variant-numeric: tabular-nums; padding: 1px 9px; border-radius: 999px; background: color-mix(in srgb, currentColor 4.5%, transparent); opacity: .8; }
.dsh-skills-stat.active { color: color-mix(in srgb, var(--dsh-sk-green) 80%, currentColor); background: color-mix(in srgb, var(--dsh-sk-green) 10%, transparent); }
.dsh-skills-stat.shadowed { color: color-mix(in srgb, var(--dsh-sk-amber) 80%, currentColor); background: color-mix(in srgb, var(--dsh-sk-amber) 10%, transparent); }
.dsh-skills-stat.invalid { color: color-mix(in srgb, var(--dsh-sk-red) 80%, currentColor); background: color-mix(in srgb, var(--dsh-sk-red) 10%, transparent); }
.dsh-skills-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: none; }
.dsh-skills-stamp { font-size: 11px; opacity: .42; font-variant-numeric: tabular-nums; }
.dsh-skills-tools { gap: 8px; }
.dsh-skills-search { flex: 1 1 240px; min-width: 170px; display: flex; align-items: center; gap: 7px; height: 34px; padding: 0 9px 0 11px; background: color-mix(in srgb, currentColor 4%, transparent); border: 1px solid color-mix(in srgb, currentColor 11%, transparent); border-radius: 9px; transition: border-color .15s, box-shadow .15s; }
.dsh-skills-search:focus-within { border-color: color-mix(in srgb, var(--dsh-sk-blue) 55%, transparent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsh-sk-blue) 13%, transparent); }
.dsh-skills-search > svg { flex: none; opacity: .4; }
.dsh-skills-search .dsh-skills-input { flex: 1 1 auto; min-width: 0; height: 100%; padding: 0; background: transparent; border: none; border-radius: 0; }
.dsh-skills-search .dsh-skills-input:focus { border: none; }
.dsh-skills-input::placeholder { color: color-mix(in srgb, currentColor 42%, transparent); }
.dsh-skills-clear { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; font: inherit; font-size: 14px; line-height: 1; color: inherit; background: color-mix(in srgb, currentColor 8%, transparent); border: none; border-radius: 50%; cursor: pointer; opacity: .6; }
.dsh-skills-clear:hover { opacity: 1; }
.dsh-skills-btn { display: inline-flex; align-items: center; justify-content: center; height: 34px; padding: 0 12px; font-size: 12.5px; font-weight: 500; border-radius: 9px; white-space: nowrap; transition: background .15s, border-color .15s; }
.dsh-skills-btn.primary { color: color-mix(in srgb, var(--dsh-sk-blue) 85%, currentColor); background: color-mix(in srgb, var(--dsh-sk-blue) 9%, transparent); border-color: color-mix(in srgb, var(--dsh-sk-blue) 28%, transparent); }
.dsh-skills-btn.primary:hover { background: color-mix(in srgb, var(--dsh-sk-blue) 15%, transparent); }
.dsh-skills-note { font-size: 12px; opacity: .55; line-height: 1.6; }
.dsh-skills-root { border-radius: 12px; border-color: color-mix(in srgb, currentColor 10%, transparent); }
.dsh-skills-root[data-source="project-dsh"], .dsh-skills-root[data-source="project-agents"] { --dsh-sk-accent: var(--dsh-sk-blue); }
.dsh-skills-root[data-source="user-dsh"] { --dsh-sk-accent: var(--dsh-sk-green); }
.dsh-skills-root[data-source="user-agents"] { --dsh-sk-accent: var(--dsh-sk-violet); }
.dsh-skills-root[data-source="custom"] { --dsh-sk-accent: var(--dsh-sk-amber); }
.dsh-skills-root-head { gap: 6px 8px; padding: 11px 14px 10px; background: color-mix(in srgb, var(--dsh-sk-accent, currentColor) 4%, transparent); border-bottom-color: color-mix(in srgb, currentColor 7%, transparent); }
.dsh-skills-rank { font-size: 10.5px; font-weight: 700; letter-spacing: .3px; padding: 2px 8px; color: color-mix(in srgb, var(--dsh-sk-accent, currentColor) 85%, currentColor); background: color-mix(in srgb, var(--dsh-sk-accent, currentColor) 11%, transparent); }
.dsh-skills-root-name { font-size: 13.5px; font-weight: 600; }
.dsh-skills-root .dsh-skills-count { font-size: 11.5px; font-weight: 400; opacity: .55; }
.dsh-skills-absent { font-size: 10.5px; padding: 1px 8px; border-radius: 999px; border: 1px dashed color-mix(in srgb, currentColor 18%, transparent); opacity: .5; white-space: nowrap; }
.dsh-skills-toggle { display: inline-flex; align-items: center; gap: 4px; padding: 3px 12px; font-size: 12px; font-weight: 500; color: color-mix(in srgb, var(--dsh-sk-accent, currentColor) 78%, currentColor); background: color-mix(in srgb, var(--dsh-sk-accent, currentColor) 8%, transparent); border-color: color-mix(in srgb, var(--dsh-sk-accent, currentColor) 22%, transparent); }
.dsh-skills-toggle:hover { background: color-mix(in srgb, var(--dsh-sk-accent, currentColor) 15%, transparent); }
.dsh-skills-path { font-size: 11px; opacity: .48; line-height: 1.45; }
.dsh-skills-row { padding: 10px 14px; gap: 10px; border-top-color: color-mix(in srgb, currentColor 6%, transparent); }
.dsh-skills-row.clickable::after { content: '›'; align-self: center; margin-left: 2px; flex: none; font-size: 15px; line-height: 1; opacity: .22; transition: opacity .15s, transform .15s; }
.dsh-skills-row.clickable:hover::after { opacity: .62; transform: translateX(2px); }
.dsh-skills-row-body { flex: 1 1 auto; gap: 3px; }
.dsh-skills-desc { opacity: .7; line-height: 1.55; }
.dsh-skills-desc mark, .dsh-skills-row-name mark { background: color-mix(in srgb, var(--dsh-sk-amber) 30%, transparent); color: inherit; border-radius: 3px; padding: 0 1px; }
.dsh-skills-pill { display: inline-flex; align-items: center; gap: 4px; line-height: 1.6; padding: 0 8px; font-weight: 500; border: 1px solid transparent; }
.dsh-skills-pill::before { content: ''; width: 5px; height: 5px; border-radius: 50%; background: currentColor; flex: none; }
.dsh-skills-pill.active { color: color-mix(in srgb, var(--dsh-sk-green) 80%, currentColor); background: color-mix(in srgb, var(--dsh-sk-green) 12%, transparent); border-color: color-mix(in srgb, var(--dsh-sk-green) 22%, transparent); }
.dsh-skills-pill.shadowed { color: color-mix(in srgb, var(--dsh-sk-amber) 78%, currentColor); background: color-mix(in srgb, var(--dsh-sk-amber) 12%, transparent); border-color: color-mix(in srgb, var(--dsh-sk-amber) 22%, transparent); }
.dsh-skills-pill.invalid { color: color-mix(in srgb, var(--dsh-sk-red) 78%, currentColor); background: color-mix(in srgb, var(--dsh-sk-red) 10%, transparent); border-color: color-mix(in srgb, var(--dsh-sk-red) 22%, transparent); }
.dsh-skills-meta { font-size: 11px; opacity: .5; }
.dsh-skills-tag { padding: 1px 8px; opacity: .72; border-color: color-mix(in srgb, currentColor 13%, transparent); background: color-mix(in srgb, currentColor 4%, transparent); }
.dsh-skills-tag.manual { color: color-mix(in srgb, var(--dsh-sk-blue) 72%, currentColor); border-color: color-mix(in srgb, var(--dsh-sk-blue) 32%, transparent); opacity: .9; }
.dsh-skills-tagflag { opacity: .5; }
.dsh-skills-more { display: block; width: 100%; box-sizing: border-box; margin: 0; padding: 9px 14px; font: inherit; font-size: 12px; color: inherit; background: transparent; border: none; border-top: 1px solid color-mix(in srgb, currentColor 6%, transparent); cursor: pointer; opacity: .6; text-align: center; }
.dsh-skills-more:hover { opacity: 1; background: color-mix(in srgb, currentColor 3%, transparent); }
.dsh-skills-empty { padding: 12px 14px; font-size: 12.5px; opacity: .5; }
.dsh-skills-peers { display: flex; flex-direction: column; gap: 8px; }
.dsh-skills-peer { display: flex; flex-direction: column; gap: 2px; padding: 9px 12px; border-radius: 10px; border: 1px solid color-mix(in srgb, currentColor 11%, transparent); background: color-mix(in srgb, currentColor 3%, transparent); font-size: 12px; line-height: 1.55; }
.dsh-skills-peer.conflict { border-color: color-mix(in srgb, var(--dsh-sk-amber) 35%, transparent); background: color-mix(in srgb, var(--dsh-sk-amber) 7%, transparent); }
.dsh-skills-peer.compatible { border-color: color-mix(in srgb, var(--dsh-sk-green) 30%, transparent); background: color-mix(in srgb, var(--dsh-sk-green) 6%, transparent); }
.dsh-skills-peer-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; font-weight: 600; font-size: 12.5px; }
.dsh-skills-peer-dot { width: 7px; height: 7px; border-radius: 50%; background: color-mix(in srgb, currentColor 40%, transparent); flex: none; }
.dsh-skills-peer.conflict .dsh-skills-peer-dot { background: var(--dsh-sk-amber); }
.dsh-skills-peer.compatible .dsh-skills-peer-dot { background: var(--dsh-sk-green); }
.dsh-skills-peer-kind { font-size: 10.5px; font-weight: 500; padding: 1px 7px; border-radius: 999px; background: color-mix(in srgb, currentColor 8%, transparent); opacity: .72; }
.dsh-skills-peer-detail { opacity: .72; }
.dsh-skills-peer-advice { opacity: .52; }
.dsh-skills-sec { border-radius: 12px; }
.dsh-skills-detail { gap: 14px; }
`

    /** Inject the stylesheet once per document. */
    function ensureCss() {
      if (typeof document === 'undefined') return
      if (document.querySelector('style[data-plugin-css="dsh-skill-map"]')) return
      const style = document.createElement('style')
      style.dataset.pluginCss = 'dsh-skill-map'
      style.textContent = CSS
      document.head.appendChild(style)
    }

    /**
     * Pin the panel to the height its slot actually offers.
     *
     * The `main` slot wrapper does not guarantee a definite height for the
     * registered component, and `height: 100%` silently degrades to `auto`
     * against an auto-height parent — which is exactly the case where a panel
     * grows past the clipped frame and its own scrollbar becomes unreachable.
     * Measuring the nearest clipping ancestor is independent of how many
     * unstyled wrappers sit between the frame and this component.
     */
    function fitPanelHeight(el) {
      if (!el || typeof el.getBoundingClientRect !== 'function') return 0
      const rect = el.getBoundingClientRect()
      if (!rect || (!rect.width && !rect.height)) return 0
      if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return 0
      let node = el.parentElement
      while (node && node !== document.body && node !== document.documentElement) {
        const style = window.getComputedStyle(node)
        if (style.overflowY !== 'visible' || style.overflowX !== 'visible') break
        node = node.parentElement
      }
      const box = node && node !== document.body ? node : document.documentElement
      if (!box || typeof box.getBoundingClientRect !== 'function') return 0
      const boxRect = box.getBoundingClientRect()
      const available = Math.round(boxRect.height - (rect.top - boxRect.top))
      if (!(available > 120)) return 0
      const next = `${available}px`
      if (el.style.height !== next) {
        el.style.height = next
        el.setAttribute('data-fit-height', 'true')
      }
      return available
    }

    const STATUS = {
      active: { label: '生效', className: 'active' },
      shadowed: { label: '被遮蔽', className: 'shadowed' },
      invalid: { label: '无效', className: 'invalid' },
    }

    /** Fetch the catalog, tolerating a page served under a path prefix. */
    async function fetchCatalog() {
      const candidates = [CATALOG_URL, './skill-map/catalog.json']
      let lastError = null
      for (const url of candidates) {
        let response
        try {
          response = await fetch(url, { cache: 'no-store' })
        } catch (error) {
          lastError = error
          continue
        }
        if (!response.ok) {
          lastError = new Error(`HTTP ${response.status} ${response.statusText}（${url}）`)
          continue
        }
        const data = await response.json()
        if (data && data.error) throw new Error(String(data.error))
        return data
      }
      throw lastError ?? new Error('catalog unavailable')
    }

    /** Fetch the catalog with one shared loader function. */
    function useCatalog() {
      const [state, setState] = React.useState({ phase: 'loading', data: null, error: null })
      const [tick, setTick] = React.useState(0)
      const lastReload = React.useRef(0)
      const reload = React.useCallback(() => {
        const now = Date.now()
        // Swallow double-clicks and bursts of change events; a genuine refresh
        // is always available again after the cooldown window.
        if (now - lastReload.current < RELOAD_COOLDOWN_MS) return
        lastReload.current = now
        setTick((value) => value + 1)
      }, [])

      React.useEffect(() => {
        let cancelled = false
        setState((prev) => ({ phase: 'loading', data: prev.data, error: null }))
        fetchCatalog()
          .then((data) => {
            if (!cancelled) setState({ phase: 'ready', data, error: null })
          })
          .catch((error) => {
            if (!cancelled) {
              setState((prev) => ({
                phase: 'error',
                data: prev.data,
                error: String((error && error.message) || error),
              }))
            }
          })
        return () => {
          cancelled = true
        }
      }, [tick])

      React.useEffect(() => {
        const id = setInterval(reload, REFRESH_MS)
        return () => clearInterval(id)
      }, [reload])

      return { ...state, reload }
    }

    /** Lazy read of one skill: frontmatter, body, raw text and its cached state. */
    async function fetchDetail(path) {
      const response = await fetch(`${DETAIL_URL}?path=${encodeURIComponent(path)}`, { cache: 'no-store' })
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      if (!response.ok) throw new Error((data && data.error) || `HTTP ${response.status} ${response.statusText}`)
      return data
    }

    /** JSON POST with the CSRF header the node half requires on writes. */
    async function postJson(url, payload) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' },
        body: JSON.stringify(payload),
        cache: 'no-store',
      })
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      if (!response.ok || (data && data.error)) {
        throw new Error((data && data.error) || `HTTP ${response.status} ${response.statusText}`)
      }
      return data
    }

    /** Read a File as base64 (without the data: prefix) for the ZIP upload body. */
    function readFileAsBase64(file) {
      return new Promise((resolvePromise, rejectPromise) => {
        const reader = new FileReader()
        reader.onerror = () => rejectPromise(new Error('读取文件失败'))
        reader.onload = () => {
          const result = String(reader.result ?? '')
          const comma = result.indexOf(',')
          resolvePromise(comma >= 0 ? result.slice(comma + 1) : result)
        }
        reader.readAsDataURL(file)
      })
    }

    /** Key/value grid rows for the info section. */
    function kvRows(entries) {
      return entries.flatMap(([key, value]) => [
        h('div', { className: 'dsh-skills-k', key: `${key}-k` }, key),
        h('div', { className: 'dsh-skills-v', key: `${key}-v` }, value),
      ])
    }

    /**
     * Detail view for one skill: metadata, editable tags, on-demand condensed
     * summary (streamed from the node half) and the full SKILL.md text.
     */
    function SkillDetail({ skill, onChanged }) {
      const [detail, setDetail] = React.useState({ phase: 'loading', data: null, error: null })
      const [tick, setTick] = React.useState(0)
      const [selectedTags, setSelectedTags] = React.useState([])
      const [tagState, setTagState] = React.useState({ saving: false, error: null, notice: null })
      const [draft, setDraft] = React.useState('')
      const [saved, setSaved] = React.useState(null)
      const [gen, setGen] = React.useState({ state: 'idle', error: null, model: null })
      const [sumState, setSumState] = React.useState({ saving: false, error: null, notice: null })
      const [editing, setEditing] = React.useState(false)
      const [form, setForm] = React.useState({
        description: '',
        whenToUse: '',
        modelInvocable: true,
        userInvocable: true,
        body: '',
      })
      const [editState, setEditState] = React.useState({ saving: false, error: null, notice: null })
      const [history, setHistory] = React.useState({ phase: 'idle', items: [], error: null })
      const [diff, setDiff] = React.useState({ phase: 'idle', file: null, text: null, error: null })
      const [restoreState, setRestoreState] = React.useState({ saving: false, error: null, notice: null })
      const abortRef = React.useRef(null)

      React.useEffect(
        () => () => {
          if (abortRef.current) abortRef.current.abort()
        },
        [],
      )

      React.useEffect(() => {
        let cancelled = false
        setDetail({ phase: 'loading', data: null, error: null })
        fetchDetail(skill.path)
          .then((data) => {
            if (cancelled) return
            setDetail({ phase: 'ready', data, error: null })
            const meta = data.meta ?? {}
            const auto = Array.isArray(meta.tags?.auto) ? meta.tags.auto : []
            const manual = Array.isArray(meta.tags?.manual) ? meta.tags.manual : []
            setSelectedTags(manual.length > 0 ? manual : auto)
            setSaved(meta.summary ?? null)
            setDraft(meta.summary?.text ?? '')
            setGen({ state: 'idle', error: null, model: null })
            setTagState({ saving: false, error: null, notice: null })
            setSumState({ saving: false, error: null, notice: null })
            setEditing(false)
            setDiff({ phase: 'idle', file: null, text: null, error: null })
            loadHistory()
          })
          .catch((error) => {
            if (!cancelled) setDetail({ phase: 'error', data: null, error: String((error && error.message) || error) })
          })
        return () => {
          cancelled = true
        }
      }, [skill.path, tick])

      /** Re-read the snapshot list for this skill. */
      const loadHistory = async () => {
        setHistory((prev) => ({ phase: 'loading', items: prev.items, error: null }))
        try {
          const response = await fetch(`${HISTORY_URL}?key=${encodeURIComponent(skill.key)}`, { cache: 'no-store' })
          let payload = null
          try {
            payload = await response.json()
          } catch {
            payload = null
          }
          if (!response.ok) throw new Error((payload && payload.error) || `HTTP ${response.status} ${response.statusText}`)
          setHistory({ phase: 'ready', items: Array.isArray(payload?.items) ? payload.items : [], error: null })
        } catch (error) {
          setHistory({ phase: 'error', items: [], error: String((error && error.message) || error) })
        }
      }

      const startEdit = () => {
        const fm = data.frontmatter ?? {}
        const rawWhen = fm.whenToUse ?? fm['when-to-use'] ?? ''
        setForm({
          description: typeof fm.description === 'string' ? fm.description : meta?.description ?? '',
          whenToUse: typeof rawWhen === 'string' ? rawWhen : '',
          modelInvocable: meta?.modelInvocable !== false,
          userInvocable: meta?.userInvocable !== false,
          body: typeof data.body === 'string' ? data.body : '',
        })
        setEditState({ saving: false, error: null, notice: null })
        setDiff({ phase: 'idle', file: null, text: null, error: null })
        setEditing(true)
      }

      const cancelEdit = () => {
        setEditing(false)
        setEditState({ saving: false, error: null, notice: null })
      }

      /** POST the form; the old file content becomes a snapshot before it is replaced. */
      const submitEdit = async () => {
        setEditState({ saving: true, error: null, notice: null })
        try {
          const result = await postJson(SAVE_URL, { key: skill.key, sha256: meta.sha256, edit: form })
          setEditing(false)
          setEditState({
            saving: false,
            error: null,
            notice: result.unchanged ? '内容没有变化，未写入文件' : '已保存到 SKILL.md（旧内容已备份到历史版本）',
          })
          setTick((value) => value + 1)
          if (typeof onChanged === 'function') onChanged()
        } catch (error) {
          setEditState({ saving: false, error: String((error && error.message) || error), notice: null })
        }
      }

      /** Fetch one snapshot's text and show a line diff against the current file. */
      const showDiff = async (item) => {
        setDiff({ phase: 'loading', file: item.file, text: null, error: null })
        try {
          const response = await fetch(
            `${HISTORY_URL}?key=${encodeURIComponent(skill.key)}&file=${encodeURIComponent(item.file)}`,
            { cache: 'no-store' },
          )
          let payload = null
          try {
            payload = await response.json()
          } catch {
            payload = null
          }
          if (!response.ok) throw new Error((payload && payload.error) || `HTTP ${response.status} ${response.statusText}`)
          setDiff({ phase: 'ready', file: item.file, text: typeof payload?.text === 'string' ? payload.text : '', error: null })
        } catch (error) {
          setDiff({ phase: 'error', file: item.file, text: null, error: String((error && error.message) || error) })
        }
      }

      /** Restore one snapshot; the content being replaced is snapshotted first. */
      const restore = async (item) => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
          const ok = window.confirm(
            `确定恢复到 ${formatTime(item.createdAt)} 的快照吗？\n当前内容会先备份到历史版本里，随时可以再恢复回来。`,
          )
          if (!ok) return
        }
        setRestoreState({ saving: true, error: null, notice: null })
        try {
          const result = await postJson(RESTORE_URL, { key: skill.key, file: item.file })
          setRestoreState({
            saving: false,
            error: null,
            notice: result.unchanged ? '当前内容与该快照相同，无需恢复' : '已恢复到所选快照（恢复前的内容已备份到历史版本）',
          })
          setDiff({ phase: 'idle', file: null, text: null, error: null })
          setTick((value) => value + 1)
          if (typeof onChanged === 'function') onChanged()
        } catch (error) {
          setRestoreState({ saving: false, error: String((error && error.message) || error), notice: null })
        }
      }

      const onToggleTag = (tag) => setSelectedTags((prev) => toggleTagIn(prev, tag))

      const saveTags = async () => {
        setTagState({ saving: true, error: null, notice: null })
        try {
          const result = await postJson(TAGS_URL, { key: skill.key, tags: selectedTags })
          setDetail((prev) =>
            prev.data ? { ...prev, data: { ...prev.data, meta: { ...prev.data.meta, tags: result.tags } } } : prev,
          )
          setTagState({
            saving: false,
            error: null,
            notice: selectedTags.length === 0 ? '已清空手动标签，显示自动推断' : '标签已保存',
          })
          if (typeof onChanged === 'function') onChanged()
        } catch (error) {
          setTagState({ saving: false, error: String((error && error.message) || error), notice: null })
        }
      }

      const resetTags = async () => {
        setTagState({ saving: true, error: null, notice: null })
        try {
          const result = await postJson(TAGS_URL, { key: skill.key, tags: [] })
          setDetail((prev) =>
            prev.data ? { ...prev, data: { ...prev.data, meta: { ...prev.data.meta, tags: result.tags } } } : prev,
          )
          setSelectedTags(Array.isArray(result.tags?.auto) ? result.tags.auto : [])
          setTagState({ saving: false, error: null, notice: '已清空手改，回到自动推断' })
          if (typeof onChanged === 'function') onChanged()
        } catch (error) {
          setTagState({ saving: false, error: String((error && error.message) || error), notice: null })
        }
      }

      const saveSummary = async (clear) => {
        setSumState({ saving: true, error: null, notice: null })
        try {
          const result = await postJson(
            SUMMARY_URL,
            clear ? { key: skill.key, clear: true } : { key: skill.key, text: draft },
          )
          setSaved(result.summary ?? null)
          if (clear) {
            setDraft('')
            setGen({ state: 'idle', error: null, model: null })
          } else if (result.summary) {
            setDraft(result.summary.text)
            setGen({ state: 'idle', error: null, model: null })
          }
          setSumState({ saving: false, error: null, notice: clear ? '精简版已清除' : '精简版已保存' })
          if (typeof onChanged === 'function') onChanged()
        } catch (error) {
          setSumState({ saving: false, error: String((error && error.message) || error), notice: null })
        }
      }

      const cancelGenerate = () => {
        if (abortRef.current) abortRef.current.abort()
      }

      const generate = async () => {
        if (abortRef.current) return
        setSumState({ error: null, notice: null })
        setGen({ state: 'running', error: null, model: null })
        setDraft('')
        const controller = new AbortController()
        abortRef.current = controller
        let acc = ''
        try {
          const response = await fetch(GENERATE_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' },
            body: JSON.stringify({ key: skill.key }),
            signal: controller.signal,
            cache: 'no-store',
          })
          if (!response.ok) {
            let message = `HTTP ${response.status} ${response.statusText}`
            try {
              const data = await response.json()
              if (data && data.error) message = String(data.error)
            } catch {
              message = `HTTP ${response.status} ${response.statusText}`
            }
            throw new Error(message)
          }
          if (!response.body || typeof response.body.getReader !== 'function') {
            throw new Error('浏览器不支持流式读取响应')
          }
          const reader = response.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          let finished = false
          let model = null
          const handleLine = (line) => {
            const trimmed = line.trim()
            if (!trimmed) return
            let event
            try {
              event = JSON.parse(trimmed)
            } catch {
              return
            }
            if (!event || typeof event !== 'object') return
            if (event.type === 'start') {
              model = event.model ?? null
              setGen({ state: 'running', error: null, model })
            } else if (event.type === 'delta') {
              if (typeof event.text === 'string') {
                acc += event.text
                setDraft(acc)
              }
            } else if (event.type === 'done') {
              finished = true
              if (typeof event.text === 'string' && event.text.length > 0) acc = event.text
              setDraft(acc)
            } else if (event.type === 'error') {
              throw new Error(String(event.error || '生成失败'))
            }
          }
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            let index
            while ((index = buffer.indexOf('\n')) >= 0) {
              const line = buffer.slice(0, index)
              buffer = buffer.slice(index + 1)
              handleLine(line)
            }
          }
          buffer += decoder.decode()
          if (buffer.trim()) handleLine(buffer)
          if (!finished) throw new Error('生成中断：没有收到完成信号')
          setGen({ state: 'done', error: null, model })
        } catch (error) {
          if (controller.signal.aborted) {
            setGen({ state: 'idle', error: null, model: null })
            setSumState({ saving: false, error: null, notice: '已取消生成，已生成的部分保留在文本框里' })
          } else {
            setGen({ state: 'error', error: String((error && error.message) || error), model: null })
          }
        } finally {
          if (abortRef.current === controller) abortRef.current = null
        }
      }

      if (detail.phase === 'loading' && !detail.data) {
        return h(
          'div',
          { className: 'dsh-skills-detail' },
          h('div', { className: 'dsh-skills-note' }, '正在读取技能详情…'),
        )
      }
      if (detail.phase === 'error') {
        return h(
          'div',
          { className: 'dsh-skills-detail' },
          h('div', { className: 'dsh-skills-error' }, `读取详情失败：${detail.error}`),
          h(
            'div',
            { className: 'dsh-skills-tools' },
            h('button', { className: 'dsh-skills-btn', onClick: () => setTick((value) => value + 1) }, '重试'),
          ),
        )
      }

      const data = detail.data
      const meta = data.meta ?? {}
      const auto = Array.isArray(meta.tags?.auto) ? meta.tags.auto : []
      const manual = Array.isArray(meta.tags?.manual) ? meta.tags.manual : []
      const stale = Boolean(saved && meta.sha256 && saved.sourceHash && saved.sourceHash !== meta.sha256)
      const dirty = draft.trim() !== (saved?.text ?? '').trim()
      const running = gen.state === 'running'
      const canSave = Boolean(draft.trim()) && !sumState.saving && (dirty || stale)
      const editable = editability(meta)
      const canEdit = editable.ok

      const infoSection = h(
        'section',
        { className: 'dsh-skills-sec' },
        h(
          'div',
          { className: 'dsh-skills-sec-head' },
          h('span', { className: 'dsh-skills-sec-title', style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' } }, meta.name || skill.name || '（未命名）'),
          h(StatusPill, { status: meta.status }),
          meta.kind === 'flat' ? h('span', { className: 'dsh-skills-meta' }, '单文件') : null,
        ),
        h(
          'div',
          { className: 'dsh-skills-kv' },
          kvRows([
            ['路径', meta.path ?? skill.path ?? ''],
            ['优先级', `rank ${meta.rank} · ${sourceLabel({ source: meta.source })}`],
            [
              '调用',
              `模型${meta.modelInvocable === false ? '不可' : '可'}自动调用 · 用户${meta.userInvocable === false ? '不可' : '可'}调用`,
            ],
            ['大小', [formatBytes(meta.size), meta.sha256 ? `sha256 ${meta.sha256.slice(0, 12)}` : ''].filter(Boolean).join(' · ')],
          ]),
        ),
        meta.description ? h('div', { className: 'dsh-skills-sub' }, meta.description) : null,
        meta.whenToUse ? h('div', { className: 'dsh-skills-note' }, `何时使用：${meta.whenToUse}`) : null,
        h(
          'div',
          { className: 'dsh-skills-tools' },
          canEdit
            ? h(
                'button',
                {
                  className: 'dsh-skills-btn',
                  onClick: editing ? cancelEdit : startEdit,
                  disabled: editState.saving || restoreState.saving,
                },
                editing ? '取消编辑' : '编辑 SKILL.md',
              )
            : h(
                'button',
                { className: 'dsh-skills-btn', disabled: true, title: editable.reason ?? '' },
                '编辑 SKILL.md',
              ),
        ),
        canEdit ? null : h('div', { className: 'dsh-skills-note' }, `不可编辑：${editable.reason}`),
        canEdit && (meta.kind === 'flat' || meta.rank === 100 || meta.rank === 200 || meta.status === 'shadowed')
          ? h(
              'div',
              { className: 'dsh-skills-note' },
              [
                meta.status === 'shadowed' ? '这是被遮蔽的同名副本：保存只改这一份，不会影响胜出的 rank。' : null,
                meta.kind === 'flat' ? '这是单文件技能（.md）：保存同样会先备份。' : null,
                meta.rank === 100 || meta.rank === 200 ? '这是项目内的技能：编辑会直接改动当前 git 工作区里的文件。' : null,
              ]
                .filter(Boolean)
                .join(' '),
            )
          : null,
        editState.error ? h('div', { className: 'dsh-skills-error' }, `保存失败：${editState.error}`) : null,
        editState.notice ? h('div', { className: 'dsh-skills-ok' }, editState.notice) : null,
      )

      const editSection = editing
        ? h(
            'section',
            { className: 'dsh-skills-sec' },
            h(
              'div',
              { className: 'dsh-skills-sec-head' },
              h('span', { className: 'dsh-skills-sec-title' }, '编辑 SKILL.md'),
              h('span', { className: 'dsh-skills-tagflag' }, `name: ${meta.name || '（未命名）'} 只读`),
            ),
            h(
              'div',
              { className: 'dsh-skills-note' },
              '保存会直接改写这个 SKILL.md；保存前会自动把当前内容备份到历史版本（最多保留 20 份）。frontmatter 里未列出的其他字段（如 metadata）原样保留。',
            ),
            h(
              'div',
              { className: 'dsh-skills-form' },
              h(
                'label',
                { className: 'dsh-skills-field' },
                h('span', { className: 'dsh-skills-label' }, 'description（必填，模型看目录时主要读它）'),
                h('textarea', {
                  className: 'dsh-skills-textarea',
                  value: form.description,
                  rows: 3,
                  onChange: (event) => setForm((prev) => ({ ...prev, description: event.target.value })),
                }),
              ),
              h(
                'label',
                { className: 'dsh-skills-field' },
                h('span', { className: 'dsh-skills-label' }, 'whenToUse（可留空；什么时候该用这个技能）'),
                h('textarea', {
                  className: 'dsh-skills-textarea',
                  value: form.whenToUse,
                  rows: 2,
                  placeholder: '例如：用户要求检查插件兼容性或升级后插件无法加载时',
                  onChange: (event) => setForm((prev) => ({ ...prev, whenToUse: event.target.value })),
                }),
              ),
              h(
                'label',
                { className: 'dsh-skills-check' },
                h('input', {
                  type: 'checkbox',
                  checked: form.modelInvocable,
                  onChange: (event) =>
                    setForm((prev) => ({ ...prev, modelInvocable: Boolean(event.target.checked) })),
                }),
                '允许模型自动调用（关闭会写入 disable-model-invocation: true）',
              ),
              h(
                'label',
                { className: 'dsh-skills-check' },
                h('input', {
                  type: 'checkbox',
                  checked: form.userInvocable,
                  onChange: (event) =>
                    setForm((prev) => ({ ...prev, userInvocable: Boolean(event.target.checked) })),
                }),
                '允许用户用 /名字 调用（关闭会写入 user-invocable: false）',
              ),
              h(
                'label',
                { className: 'dsh-skills-field' },
                h('span', { className: 'dsh-skills-label' }, '正文（frontmatter 之后的 Markdown）'),
                h('textarea', {
                  className: 'dsh-skills-textarea',
                  value: form.body,
                  rows: 14,
                  spellCheck: false,
                  onChange: (event) => setForm((prev) => ({ ...prev, body: event.target.value })),
                }),
              ),
            ),
            h(
              'div',
              { className: 'dsh-skills-tools' },
              h(
                'button',
                { className: 'dsh-skills-btn', onClick: submitEdit, disabled: editState.saving },
                editState.saving ? '保存中…' : '保存到 SKILL.md',
              ),
              h(
                'button',
                { className: 'dsh-skills-btn', onClick: cancelEdit, disabled: editState.saving },
                '取消',
              ),
            ),
          )
        : null

      const tagsSection = h(
        'section',
        { className: 'dsh-skills-sec' },
        h(
          'div',
          { className: 'dsh-skills-sec-head' },
          h('span', { className: 'dsh-skills-sec-title' }, '标签'),
          manual.length > 0
            ? h('span', { className: 'dsh-skills-tagflag' }, '手改')
            : h('span', { className: 'dsh-skills-badge neutral' }, '自动推断'),
        ),
        h(
          'div',
          { className: 'dsh-skills-note' },
          `自动推断：${auto.join('、') || '（无）'}。点击切换你的手动标签；手改优先于自动推断，清空手改则回到自动标签。`,
        ),
        h(
          'div',
          { className: 'dsh-skills-taglist' },
          TAG_CATEGORIES.map((tag) =>
            h(
              'button',
              {
                key: tag,
                type: 'button',
                className: 'dsh-skills-tagbtn',
                'aria-pressed': selectedTags.includes(tag) ? 'true' : 'false',
                disabled: tagState.saving,
                onClick: () => onToggleTag(tag),
              },
              tag,
            ),
          ),
        ),
        h(
          'div',
          { className: 'dsh-skills-tools' },
          h(
            'button',
            { className: 'dsh-skills-btn', onClick: saveTags, disabled: tagState.saving },
            tagState.saving ? '保存中…' : '保存标签',
          ),
          h(
            'button',
            { className: 'dsh-skills-btn', onClick: resetTags, disabled: tagState.saving || manual.length === 0 },
            '清空手改（回到自动）',
          ),
        ),
        tagState.error ? h('div', { className: 'dsh-skills-error' }, `保存标签失败：${tagState.error}`) : null,
        tagState.notice ? h('div', { className: 'dsh-skills-ok' }, tagState.notice) : null,
      )

      const summarySection = h(
        'section',
        { className: 'dsh-skills-sec' },
        h(
          'div',
          { className: 'dsh-skills-sec-head' },
          h('span', { className: 'dsh-skills-sec-title' }, '精简版'),
          dirty ? h('span', { className: 'dsh-skills-badge neutral' }, '未保存') : null,
          stale ? h('span', { className: 'dsh-skills-badge' }, '已过期') : null,
          gen.state === 'done' ? h('span', { className: 'dsh-skills-ok' }, '刚生成，尚未保存') : null,
        ),
        h(
          'div',
          { className: 'dsh-skills-note' },
          '只有点击“生成精简版”才会调用默认模型，安装时不会自动生成。生成或修改后记得保存。',
        ),
        saved
          ? h(
              'div',
              { className: 'dsh-skills-note' },
              `已保存：${formatTime(saved.updatedAt)}${saved.model ? ` · ${saved.model}` : ''}${stale ? '（技能原文已变化，这份精简版可能已过期，建议重新生成）' : ''}`,
            )
          : h('div', { className: 'dsh-skills-note' }, '还没有保存精简版。'),
        h('textarea', {
          className: 'dsh-skills-textarea',
          value: draft,
          rows: 7,
          readOnly: running,
          placeholder: '点击“生成精简版”，或直接在这里写一份自己的精简版…',
          onChange: (event) => setDraft(event.target.value),
        }),
        h(
          'div',
          { className: 'dsh-skills-tools' },
          running
            ? h(
                'button',
                { className: 'dsh-skills-btn', onClick: cancelGenerate },
                h('span', { className: 'dsh-skills-spin' }),
                '取消生成',
              )
            : h(
                'button',
                { className: 'dsh-skills-btn', onClick: generate, disabled: sumState.saving },
                gen.state === 'error' ? '重试生成' : saved || draft.trim() ? '重新生成' : '生成精简版',
              ),
          h(
            'button',
            { className: 'dsh-skills-btn', onClick: () => saveSummary(false), disabled: !canSave },
            sumState.saving ? '保存中…' : '保存精简版',
          ),
          h(
            'button',
            { className: 'dsh-skills-btn', onClick: () => saveSummary(true), disabled: sumState.saving || (!saved && !draft.trim()) },
            '清除精简版',
          ),
        ),
        running && gen.model ? h('div', { className: 'dsh-skills-note' }, `正在用 ${gen.model} 生成…`) : null,
        gen.state === 'error'
          ? h('div', { className: 'dsh-skills-error' }, `生成失败：${gen.error}（可点“重试生成”）`)
          : null,
        sumState.error ? h('div', { className: 'dsh-skills-error' }, `保存失败：${sumState.error}`) : null,
        sumState.notice ? h('div', { className: 'dsh-skills-ok' }, sumState.notice) : null,
      )

      const rawSection = h(
        'section',
        { className: 'dsh-skills-sec' },
        h(
          'div',
          { className: 'dsh-skills-sec-head' },
          h('span', { className: 'dsh-skills-sec-title' }, 'SKILL.md 原文'),
          h('span', { className: 'dsh-skills-count' }, '只读'),
        ),
        h('pre', { className: 'dsh-skills-pre' }, data.raw ?? data.body ?? ''),
      )

      const diffView = diff.phase === 'ready' ? diffLines(diff.text ?? '', data.raw ?? data.body ?? '') : null
      const historySection = h(
        'section',
        { className: 'dsh-skills-sec' },
        h(
          'div',
          { className: 'dsh-skills-sec-head' },
          h('span', { className: 'dsh-skills-sec-title' }, '历史版本'),
          history.items.length > 0 ? h('span', { className: 'dsh-skills-count' }, `· ${history.items.length} 份快照`) : null,
          h(
            'button',
            { className: 'dsh-skills-btn', onClick: loadHistory, disabled: history.phase === 'loading' },
            history.phase === 'loading' ? '读取中…' : '刷新历史',
          ),
        ),
        h(
          'div',
          { className: 'dsh-skills-note' },
          '每次保存或恢复前都会自动快照旧内容，存放在插件数据目录（不在技能目录里），最多保留 20 份。',
        ),
        history.error ? h('div', { className: 'dsh-skills-error' }, `读取历史失败：${history.error}`) : null,
        history.phase === 'ready' && history.items.length === 0
          ? h('div', { className: 'dsh-skills-empty' }, '还没有历史快照（第一次保存或恢复时才会产生）。')
          : null,
        ...history.items.map((item) =>
          h(
            'div',
            { className: 'dsh-skills-histrow', key: item.file },
            h(
              'div',
              { className: 'dsh-skills-histmain' },
              h('span', { className: 'dsh-skills-histtime' }, formatTime(item.createdAt)),
              h('span', { className: 'dsh-skills-badge neutral' }, opLabel(item.op)),
              h('span', { className: 'dsh-skills-meta' }, `${formatBytes(item.size)} · ${String(item.sha256 ?? '').slice(0, 8)}`),
              item.current ? h('span', { className: 'dsh-skills-badge' }, '与当前一致') : null,
            ),
            h(
              'div',
              { className: 'dsh-skills-tools' },
              h(
                'button',
                {
                  className: 'dsh-skills-btn',
                  onClick: () => showDiff(item),
                  disabled: diff.phase === 'loading' && diff.file === item.file,
                },
                diff.phase === 'loading' && diff.file === item.file ? '读取中…' : '对比当前',
              ),
              h(
                'button',
                { className: 'dsh-skills-btn', onClick: () => restore(item), disabled: restoreState.saving || item.current },
                '恢复此版本',
              ),
            ),
          ),
        ),
        restoreState.error ? h('div', { className: 'dsh-skills-error' }, `恢复失败：${restoreState.error}`) : null,
        restoreState.notice ? h('div', { className: 'dsh-skills-ok' }, restoreState.notice) : null,
        diff.phase === 'error' ? h('div', { className: 'dsh-skills-error' }, `读取快照失败：${diff.error}`) : null,
        diffView
          ? h(
              'div',
              { className: 'dsh-skills-diffwrap' },
              h(
                'div',
                { className: 'dsh-skills-note' },
                `快照（${diff.file}）→ 当前：+${diffView.filter((entry) => entry.type === 'add').length} 行 / -${diffView.filter((entry) => entry.type === 'del').length} 行。“-”是快照有而当前没有的行，“+”是当前新增的行。`,
              ),
              h(
                'div',
                { className: 'dsh-skills-pre dsh-skills-diff' },
                diffView.map((entry, index) =>
                  h(
                    'div',
                    { key: index, className: `dsh-skills-diffline ${entry.type}` },
                    `${entry.type === 'add' ? '+' : entry.type === 'del' ? '-' : ' '} ${entry.line}`,
                  ),
                ),
              ),
              h(
                'div',
                { className: 'dsh-skills-tools' },
                h(
                  'button',
                  { className: 'dsh-skills-btn', onClick: () => setDiff({ phase: 'idle', file: null, text: null, error: null }) },
                  '收起对比',
                ),
              ),
            )
          : null,
      )

      return h(
        'div',
        { className: 'dsh-skills-detail' },
        infoSection,
        editSection,
        tagsSection,
        summarySection,
        historySection,
        rawSection,
      )
    }

    function StatusPill({ status }) {
      const meta = STATUS[status] ?? STATUS.invalid
      return h('span', { className: `dsh-skills-pill ${meta.className}` }, meta.label)
    }

    /** Effective tags: manual selection wins; an empty manual list falls back to auto tags. */
    function effectiveTags(tags) {
      const auto = Array.isArray(tags?.auto) ? tags.auto : []
      const manual = Array.isArray(tags?.manual) ? tags.manual : []
      if (manual.length > 0) return { list: manual, manual: true }
      return { list: auto, manual: false }
    }

    /** Toggle one tag in a selection (order kept, no duplicates). */
    function toggleTagIn(tags, tag) {
      return tags.includes(tag) ? tags.filter((item) => item !== tag) : [...tags, tag]
    }

    /**
     * Whether the edit form may open for this skill. Mirrors editableError() on
     * the node half (that one is authoritative; this only drives the button).
     * @returns {{ok:boolean, reason:string|null}}
     */
    function editability(meta) {
      if (!meta || typeof meta !== 'object') return { ok: false, reason: '缺少技能信息' }
      if (meta.status !== 'active' && meta.status !== 'shadowed') {
        const label = meta.status === 'invalid' ? '无效' : meta.status === 'disabled' ? '已停用' : String(meta.status ?? '未知')
        return { ok: false, reason: `技能状态为「${label}」，只有生效或被遮蔽的技能可以编辑` }
      }
      if (typeof meta.rank === 'number' && meta.rank >= 600) {
        return { ok: false, reason: '内置或运行时技能（rank 600）只读' }
      }
      if (meta.writability === 'readonly') return { ok: false, reason: '文件不可写或只读' }
      return { ok: true, reason: null }
    }

    /** Short label for a backup snapshot kind. */
    function opLabel(op) {
      if (op === 'edit') return '编辑前'
      if (op === 'restore') return '恢复前'
      return String(op || '快照')
    }

    /**
     * Line diff (before -> after) built on an LCS table after trimming the
     * common prefix/suffix. Returns [{type:'eq'|'del'|'add', line}] where 'del'
     * lines exist only in `before` and 'add' lines exist only in `after`.
     * Very large inputs fall back to "all removed, then all added".
     */
    function diffLines(beforeText, afterText) {
      const before = String(beforeText ?? '').replace(/\r\n/g, '\n').split('\n')
      const after = String(afterText ?? '').replace(/\r\n/g, '\n').split('\n')
      let prefix = 0
      while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++
      let suffix = 0
      while (
        suffix < before.length - prefix &&
        suffix < after.length - prefix &&
        before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
      ) {
        suffix++
      }
      const a = before.slice(prefix, before.length - suffix)
      const b = after.slice(prefix, after.length - suffix)
      const lines = []
      for (let i = 0; i < prefix; i++) lines.push({ type: 'eq', line: before[i] })
      const n = a.length
      const m = b.length
      if (n > 0 && m > 0 && n * m <= 4000000) {
        const table = []
        for (let i = 0; i <= n; i++) table.push(new Int32Array(m + 1))
        for (let i = n - 1; i >= 0; i--) {
          for (let j = m - 1; j >= 0; j--) {
            table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
          }
        }
        let i = 0
        let j = 0
        while (i < n && j < m) {
          if (a[i] === b[j]) {
            lines.push({ type: 'eq', line: a[i] })
            i++
            j++
          } else if (table[i + 1][j] >= table[i][j + 1]) {
            lines.push({ type: 'del', line: a[i] })
            i++
          } else {
            lines.push({ type: 'add', line: b[j] })
            j++
          }
        }
        while (i < n) lines.push({ type: 'del', line: a[i++] })
        while (j < m) lines.push({ type: 'add', line: b[j++] })
      } else {
        for (const line of a) lines.push({ type: 'del', line })
        for (const line of b) lines.push({ type: 'add', line })
      }
      for (let k = 0; k < suffix; k++) lines.push({ type: 'eq', line: before[before.length - suffix + k] })
      return lines
    }

    function formatBytes(size) {
      if (typeof size !== 'number' || !Number.isFinite(size)) return ''
      if (size < 1024) return `${size} B`
      if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
      return `${(size / (1024 * 1024)).toFixed(1)} MB`
    }

    function formatTime(value) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value)
      const pad = (n) => String(n).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    /** HH:mm:ss — used by the catalog's "updated at" stamp. */
    function formatClock(value) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      const pad = (n) => String(n).padStart(2, '0')
      return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    }

    /**
     * Split `text` around every case-insensitive occurrence of `query`.
     * Returns a plain string when nothing matches, otherwise an array of
     * strings and <mark> elements ready to drop into JSX.
     */
    function highlight(text, query) {
      const source = String(text ?? '')
      const needle = String(query ?? '').trim().toLowerCase()
      if (!needle || !source) return source
      const lower = source.toLowerCase()
      if (!lower.includes(needle)) return source
      const parts = []
      let from = 0
      let at = lower.indexOf(needle)
      while (at !== -1) {
        if (at > from) parts.push(source.slice(from, at))
        parts.push(h('mark', { key: `m${at}` }, source.slice(at, at + needle.length)))
        from = at + needle.length
        at = lower.indexOf(needle, from)
      }
      if (from < source.length) parts.push(source.slice(from))
      return parts
    }

    const PEER_KIND_LABEL = { conflict: '编辑冲突', compatible: '已兼容', info: '仅提示' }

    /**
     * Companion skill-manager plugins found in the active profile. Advisory
     * only: the node half decides what is listed, this just renders it.
     */
    function PeerNotice({ peers }) {
      const list = peers && Array.isArray(peers.peers) ? peers.peers : []
      if (list.length === 0) return null
      return h(
        'div',
        { className: 'dsh-skills-peers' },
        list.map((peer) =>
          h(
            'div',
            { key: peer.id, className: `dsh-skills-peer ${peer.kind}` },
            h(
              'div',
              { className: 'dsh-skills-peer-head' },
              h('span', { className: 'dsh-skills-peer-dot' }),
              h('span', { className: 'dsh-skills-peer-title' }, peer.title),
              peer.version ? h('span', { className: 'dsh-skills-ver' }, `v${peer.version}`) : null,
              h('span', { className: 'dsh-skills-peer-kind' }, PEER_KIND_LABEL[peer.kind] ?? '提示'),
            ),
            h('div', { className: 'dsh-skills-peer-detail' }, peer.detail),
            h('div', { className: 'dsh-skills-peer-advice' }, peer.advice),
          ),
        ),
      )
    }

    /** Small tag chips shown on rows and in the detail panel. */
    function TagChips({ tags }) {
      const effective = effectiveTags(tags)
      if (effective.list.length === 0) return null
      return h(
        'div',
        { className: 'dsh-skills-taglist' },
        effective.manual ? h('span', { className: 'dsh-skills-tagflag' }, '手改') : null,
        effective.list.map((tag) => h('span', { key: tag, className: `dsh-skills-tag${effective.manual ? ' manual' : ''}` }, tag)),
      )
    }

    function SkillRow({ skill, onOpen, query }) {
      const description = skill.description || skill.reason || ''
      const open = typeof onOpen === 'function' ? () => onOpen(skill) : undefined
      return h(
        'div',
        {
          className: `dsh-skills-row${open ? ' clickable' : ''}`,
          onClick: open,
          role: open ? 'button' : undefined,
          tabIndex: open ? 0 : undefined,
          title: open ? '点击查看详情' : undefined,
          onKeyDown: open
            ? (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  open()
                }
              }
            : undefined,
        },
        h(StatusPill, { status: skill.status }),
        h(
          'div',
          { className: 'dsh-skills-row-body' },
          h(
            'div',
            null,
            h('span', { className: 'dsh-skills-row-name' }, highlight(skill.name || skill.displayName || '（未命名）', query)),
            skill.kind === 'flat' ? h('span', { className: 'dsh-skills-meta' }, '  单文件') : null,
          ),
          description ? h('div', { className: 'dsh-skills-desc', title: description }, highlight(description, query)) : null,
          h(TagChips, { tags: skill.tags }),
          skill.status === 'shadowed' && skill.winner
            ? h(
                'div',
                { className: 'dsh-skills-meta' },
                `胜出者：rank ${skill.winner.rank} · ${skill.winner.path}`,
              )
            : null,
          skill.notes && skill.notes.length > 0
            ? h('div', { className: 'dsh-skills-meta' }, skill.notes.join('；'))
            : null,
        ),
      )
    }

    /**
     * One discovery priority (rank). A group starts collapsed; the header button
     * expands it. While a search query is active the matches are always shown,
     * so filtering never hides what the user is looking for.
     */
    function RootSection({ root, query, onOpen, expanded = false, onToggle }) {
      const all = root.skills ?? []
      const skills = all.filter((skill) => matches(skill, query))
      const hidden = all.length - skills.length
      const searching = Boolean(query && query.trim())
      const open = expanded === true || searching
      const [limit, setLimit] = React.useState(PAGE_SIZE)
      const shown = skills.slice(0, Math.max(PAGE_SIZE, limit))
      const remaining = skills.length - shown.length
      return h(
        'section',
        { className: 'dsh-skills-root', 'data-open': open ? '1' : '0', 'data-source': root.source },
        h(
          'div',
          { className: 'dsh-skills-root-head' },
          h('span', { className: 'dsh-skills-rank' }, `rank ${root.rank}`),
          h('span', { className: 'dsh-skills-root-name' }, sourceLabel(root)),
          h('span', { className: 'dsh-skills-count' }, `· ${all.length} 个`),
          root.exists === false
            ? h('span', { className: 'dsh-skills-absent' }, '目录不存在')
            : all.length === 0
              ? h('span', { className: 'dsh-skills-absent' }, '空目录')
              : null,
          all.length > 0 && !searching
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-skills-toggle',
                  'aria-expanded': open,
                  onClick: () => {
                    if (typeof onToggle === 'function') onToggle()
                  },
                },
                open ? '收起' : `展开（${all.length}）`,
              )
            : null,
          h('span', { className: 'dsh-skills-path' }, root.path),
        ),
        root.exists === false || !open
          ? null
          : skills.length === 0
            ? h('div', { className: 'dsh-skills-empty' }, query ? '没有匹配的技能' : '空目录')
            : shown.map((skill) => h(SkillRow, { key: `${skill.path}`, skill, onOpen, query })),
        remaining > 0
          ? h(
              'button',
              {
                type: 'button',
                className: 'dsh-skills-more',
                onClick: () => setLimit((value) => value + PAGE_SIZE),
              },
              `显示更多（还有 ${remaining} 个）`,
            )
          : null,
        hidden > 0
          ? h('div', { className: 'dsh-skills-empty' }, `已按筛选隐藏 ${hidden} 个`)
          : null,
      )
    }

    function sourceLabel(root) {
      switch (root.source) {
        case 'project-dsh':
          return '项目 .dsh/skills'
        case 'project-agents':
          return '项目 .agents/skills'
        case 'custom':
          return '自定义目录'
        case 'user-dsh':
          return '用户 .dsh/skills'
        case 'user-agents':
          return '共享 .agents/skills'
        default:
          return root.source
      }
    }

    function matches(skill, query) {
      if (!query) return true
      const needle = query.toLowerCase()
      return (
        String(skill.name ?? '').toLowerCase().includes(needle) ||
        String(skill.displayName ?? '').toLowerCase().includes(needle) ||
        String(skill.description ?? '').toLowerCase().includes(needle)
      )
    }

    /**
     * Installer card: preview a GitHub repository archive or a local ZIP, then
     * copy one bundle (or every valid bundle of a ZIP) into a skill root. The
     * node half enforces the same rules; this card only drives the UI.
     */
    function InstallPanel({ onInstalled, onClose }) {
      const [source, setSource] = React.useState(SOURCE_GITHUB)
      const [spec, setSpec] = React.useState('')
      const [branch, setBranch] = React.useState('')
      const [directory, setDirectory] = React.useState('')
      const [zipName, setZipName] = React.useState('')
      const [zipBase64, setZipBase64] = React.useState('')
      const [options, setOptions] = React.useState(null)
      const [optionsError, setOptionsError] = React.useState(null)
      const [target, setTarget] = React.useState('user-dsh')
      const [customDir, setCustomDir] = React.useState('')
      const [preview, setPreview] = React.useState(null)
      const [previewError, setPreviewError] = React.useState(null)
      const [previewing, setPreviewing] = React.useState(false)
      const [installing, setInstalling] = React.useState('')
      const [installError, setInstallError] = React.useState(null)
      const [result, setResult] = React.useState(null)

      React.useEffect(() => {
        let alive = true
        fetch(INSTALL_OPTIONS_URL, { cache: 'no-store' })
          .then(async (response) => {
            let data = null
            try {
              data = await response.json()
            } catch {
              data = null
            }
            return { ok: response.ok, status: response.status, data }
          })
          .then(({ ok, status, data }) => {
            if (!alive) return
            if (!ok || !data || !data.ok) {
              setOptionsError(String((data && data.error) || `无法读取安装选项（HTTP ${status}，重启 dsh web 后再试）`))
              return
            }
            setOptions(data)
            setTarget(data.defaultTarget === 'project' || data.defaultTarget === 'custom' ? data.defaultTarget : 'user-dsh')
            if (data.defaultCustomDir) setCustomDir(String(data.defaultCustomDir))
          })
          .catch((error) => {
            if (alive) setOptionsError(String((error && error.message) || error))
          })
        return () => {
          alive = false
        }
      }, [])

      const validSkills = preview ? (preview.skills || []).filter((item) => item.valid) : []
      const invalidSkills = preview ? (preview.skills || []).filter((item) => !item.valid) : []
      const destinations = (options && options.destinations) || [
        { target: 'user-dsh', label: '全局 · ~/.dsh/skills', path: '' },
        { target: 'project', label: '当前工作区 · .dsh/skills', path: '' },
        { target: 'custom', label: '自定义目录', path: '' },
      ]
      const chosenDestination = destinations.find((item) => item.target === target) || destinations[0]
      const limits = (options && options.limits) || null

      function fail(error) {
        return String((error && error.message) || error || '未知错误')
      }

      async function runPreview() {
        setInstallError(null)
        setResult(null)
        setPreviewError(null)
        setPreview(null)
        if (source === SOURCE_ZIP && !zipBase64) {
          setPreviewError('请先选择一个 ZIP 文件')
          return
        }
        if (source === SOURCE_GITHUB && !spec.trim()) {
          setPreviewError('请填写 GitHub 仓库，例如 owner/repo 或 GitHub 链接')
          return
        }
        setPreviewing(true)
        try {
          const payload =
            source === SOURCE_ZIP
              ? { source: 'zip', zipBase64, zipFileName: zipName }
              : { source: 'github', spec: spec.trim(), branch: branch.trim(), directory: directory.trim() }
          setPreview(await postJson(INSTALL_PREVIEW_URL, payload))
        } catch (error) {
          setPreviewError(fail(error))
        } finally {
          setPreviewing(false)
        }
      }

      async function runInstall(dirOverride) {
        if (installing) return
        setInstallError(null)
        setResult(null)
        if (target === 'custom' && !customDir.trim()) {
          setInstallError('请填写自定义安装目录（绝对路径）')
          return
        }
        setInstalling(dirOverride || (source === SOURCE_ZIP ? '*zip' : '*'))
        try {
          const common = { target, ...(target === 'custom' ? { destDir: customDir.trim() } : {}) }
          const payload =
            source === SOURCE_ZIP
              ? { source: 'zip', zipBase64, zipFileName: zipName, directory: dirOverride || '', ...common }
              : {
                  source: 'github',
                  spec: spec.trim(),
                  branch: preview && preview.branch ? preview.branch : branch.trim(),
                  directory: dirOverride || '',
                  ...common,
                }
          const data = await postJson(INSTALL_URL, payload)
          setResult(data)
          if (onInstalled) onInstalled()
        } catch (error) {
          setInstallError(fail(error))
        } finally {
          setInstalling('')
        }
      }

      function onPickFile(event) {
        const file = event && event.target && event.target.files && event.target.files[0]
        if (!file) return
        setPreview(null)
        setPreviewError(null)
        setResult(null)
        setInstallError(null)
        const maxUpload = limits && limits.maxUploadZipBytes
        if (maxUpload && file.size > maxUpload) {
          setPreviewError(`ZIP 文件过大（上限 ${Math.round(maxUpload / 1024 / 1024)} MiB）`)
          return
        }
        readFileAsBase64(file)
          .then((base64) => {
            setZipName(String(file.name || 'upload.zip'))
            setZipBase64(base64)
          })
          .catch((error) => setPreviewError(fail(error)))
      }

      const previewInfo = preview
        ? h(
            'div',
            { className: 'dsh-skills-note' },
            preview.source === SOURCE_GITHUB
              ? `github.com/${preview.owner}/${preview.repo} · 分支 ${preview.branch} · 发现 ${validSkills.length} 个有效技能${invalidSkills.length ? `、${invalidSkills.length} 个无效` : ''}`
              : `ZIP ${preview.zipFileName || zipName} · 发现 ${validSkills.length} 个有效技能${invalidSkills.length ? `、${invalidSkills.length} 个无效` : ''}`,
          )
        : null

      const skillItems = validSkills.map((item) =>
        h(
          'div',
          { className: 'dsh-skills-installitem', key: item.key || item.directory },
          h(
            'div',
            { className: 'dsh-skills-installitem-main' },
            h('div', { className: 'dsh-skills-row-name' }, item.name),
            h('div', { className: 'dsh-skills-meta' }, item.directory || '（仓库根目录）'),
            item.description ? h('div', { className: 'dsh-skills-desc' }, item.description) : null,
          ),
          h(
            'button',
            { className: 'dsh-skills-btn', onClick: () => runInstall(item.directory), disabled: Boolean(installing) },
            installing === item.directory ? h('span', { className: 'dsh-skills-spin' }) : null,
            '安装这个',
          ),
        ),
      )

      const invalidItems = invalidSkills.map((item) =>
        h(
          'div',
          { className: 'dsh-skills-installitem', key: `bad-${item.key || item.directory}` },
          h(
            'div',
            { className: 'dsh-skills-installitem-main' },
            h('div', { className: 'dsh-skills-row-name' }, item.name || item.directory || '（未知目录）'),
            h('div', { className: 'dsh-skills-warn' }, `跳过：${item.reason || '无效的技能'}`),
          ),
        ),
      )

      const resultSection = result
        ? h(
            'div',
            { className: 'dsh-skills-sec' },
            h('div', { className: 'dsh-skills-sec-title' }, '安装结果'),
            result.installed && result.installed.length > 0
              ? h('div', { className: 'dsh-skills-ok' }, `已安装 ${result.installed.length} 个技能 → ${result.destRoot}`)
              : h('div', { className: 'dsh-skills-warn' }, '没有安装任何技能'),
            ...(result.installed || []).map((item) =>
              h(
                'div',
                { className: 'dsh-skills-note', key: `installed-${item.path}` },
                `✓ ${item.name} → ${item.path}${item.status === 'shadowed' ? '（同名技能已存在且优先级更高，本次安装被遮蔽）' : ''}`,
              ),
            ),
            ...(result.conflicts || []).map((item) =>
              h('div', { className: 'dsh-skills-warn', key: `conflict-${item.directory || item.name}` }, `⚠ ${item.name}：${item.reason}`),
            ),
            ...(result.skipped || []).map((item) =>
              h('div', { className: 'dsh-skills-note', key: `skipped-${item.directory || item.name}` }, `跳过 ${item.name || item.directory}：${item.reason || '无效的技能'}`),
            ),
            result.skippedEntries && result.skippedEntries.length > 0
              ? h('div', { className: 'dsh-skills-warn' }, `已跳过 ${result.skippedEntries.length} 个不安全的归档条目（越界路径或符号链接）`)
              : null,
            h('div', { className: 'dsh-skills-note' }, '提示：同名技能不会被覆盖；修改变更后可在列表里点“刷新”查看。'),
          )
        : null

      return h(
        'div',
        { className: 'dsh-skills-sec dsh-skills-install' },
        h(
          'div',
          { className: 'dsh-skills-sec-head' },
          h('div', { className: 'dsh-skills-sec-title' }, '安装技能'),
          h('button', { className: 'dsh-skills-btn', onClick: onClose }, '关闭'),
        ),
        h(
          'div',
          { className: 'dsh-skills-install-row' },
          h(
            'button',
            {
              className: 'dsh-skills-tagbtn',
              'aria-pressed': source === SOURCE_GITHUB ? 'true' : 'false',
              onClick: () => {
                setSource(SOURCE_GITHUB)
                setPreview(null)
                setPreviewError(null)
              },
            },
            'GitHub 仓库',
          ),
          h(
            'button',
            {
              className: 'dsh-skills-tagbtn',
              'aria-pressed': source === SOURCE_ZIP ? 'true' : 'false',
              onClick: () => {
                setSource(SOURCE_ZIP)
                setPreview(null)
                setPreviewError(null)
              },
            },
            'ZIP 文件',
          ),
        ),
        optionsError ? h('div', { className: 'dsh-skills-error' }, `读取安装选项失败：${optionsError}`) : null,
        source === SOURCE_GITHUB
          ? h(
              'div',
              { className: 'dsh-skills-form' },
              h(
                'div',
                { className: 'dsh-skills-field' },
                h('span', { className: 'dsh-skills-label' }, '仓库地址（owner/repo，或 GitHub 链接）'),
                h('input', {
                  className: 'dsh-skills-input',
                  value: spec,
                  placeholder: '例如 anthropics/skills 或 https://github.com/owner/repo/tree/main/skills/docx',
                  onChange: (event) => setSpec(event.target.value),
                }),
              ),
              h(
                'div',
                { className: 'dsh-skills-install-row' },
                h('input', {
                  className: 'dsh-skills-input',
                  value: branch,
                  placeholder: '分支（留空：先 main 后 master）',
                  onChange: (event) => setBranch(event.target.value),
                }),
                h('input', {
                  className: 'dsh-skills-input',
                  value: directory,
                  placeholder: '仓库内目录（留空：自动发现）',
                  onChange: (event) => setDirectory(event.target.value),
                }),
              ),
              h('div', { className: 'dsh-skills-note' }, '下载整个仓库的 ZIP 归档（上限 64 MiB），先在临时目录里解析，点“安装这个”之前不会写入技能目录。'),
            )
          : h(
              'div',
              { className: 'dsh-skills-form' },
              h('input', { className: 'dsh-skills-file', type: 'file', accept: '.zip,application/zip', onChange: onPickFile }),
              h('div', { className: 'dsh-skills-note' }, zipName ? `已选择 ${zipName}` : '选择一个 ZIP 文件（上限 16 MiB，解压后 128 MiB / 4000 个条目）。'),
              h('div', { className: 'dsh-skills-note' }, 'ZIP 里含有效 SKILL.md 的目录会被识别为技能；同名技能不会被覆盖。'),
            ),
        h(
          'div',
          { className: 'dsh-skills-install-row' },
          h(
            'button',
            { className: 'dsh-skills-btn', onClick: runPreview, disabled: previewing },
            previewing ? h('span', { className: 'dsh-skills-spin' }) : null,
            previewing ? '获取中…' : '获取技能列表',
          ),
        ),
        previewError ? h('div', { className: 'dsh-skills-error' }, `获取失败：${previewError}`) : null,
        previewInfo,
        skillItems.length > 0 ? h('div', { className: 'dsh-skills-installlist' }, skillItems) : null,
        preview && validSkills.length === 0 && previewError === null
          ? h('div', { className: 'dsh-skills-warn' }, '归档里没有找到可安装的技能（需要含有效 frontmatter 的 SKILL.md 目录）。')
          : null,
        source === SOURCE_ZIP && validSkills.length > 1
          ? h(
              'button',
              { className: 'dsh-skills-btn', onClick: () => runInstall(''), disabled: Boolean(installing) },
              installing === '*zip' ? h('span', { className: 'dsh-skills-spin' }) : null,
              `安装全部有效技能（${validSkills.length} 个）`,
            )
          : null,
        invalidItems.length > 0 ? h('div', { className: 'dsh-skills-installlist' }, invalidItems) : null,
        optionsError
          ? null
          : h(
              'div',
              { className: 'dsh-skills-field' },
              h('span', { className: 'dsh-skills-label' }, '安装到哪里（选择会存为下次默认）'),
              h(
                'div',
                { className: 'dsh-skills-install-row' },
                ...destinations.map((item) =>
                  h(
                    'button',
                    {
                      className: 'dsh-skills-tagbtn',
                      key: item.target,
                      'aria-pressed': target === item.target ? 'true' : 'false',
                      onClick: () => setTarget(item.target),
                    },
                    item.label,
                  ),
                ),
              ),
              target === 'custom'
                ? h('input', {
                    className: 'dsh-skills-input',
                    value: customDir,
                    placeholder: '绝对路径，例如 D:\\my-skills',
                    onChange: (event) => setCustomDir(event.target.value),
                  })
                : h('div', { className: 'dsh-skills-meta' }, chosenDestination && chosenDestination.path ? chosenDestination.path : ''),
            ),
        installError ? h('div', { className: 'dsh-skills-error' }, `安装失败：${installError}`) : null,
        resultSection,
      )
    }

    function SkillMapPage() {
      ensureCss()
      const { phase, data, error, reload } = useCatalog()
      const [query, setQuery] = React.useState('')
      const [selected, setSelected] = React.useState(null)
      const [installOpen, setInstallOpen] = React.useState(false)
      const [expandedRoots, setExpandedRoots] = React.useState({})
      const panelRef = React.useRef(null)

      // The slot wrapper may leave the height to content; pin it so the body
      // region always gets a bounded box to scroll in.
      React.useLayoutEffect(() => {
        const el = panelRef.current
        if (!el || typeof window === 'undefined') return undefined
        const apply = () => fitPanelHeight(el)
        apply()
        window.addEventListener('resize', apply)
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(apply) : null
        if (observer) {
          observer.observe(el)
          if (el.parentElement) observer.observe(el.parentElement)
        }
        return () => {
          window.removeEventListener('resize', apply)
          if (observer) observer.disconnect()
        }
      }, [phase])

      const totals = (data && data.totals) ?? null
      const roots = (data && data.roots) ?? []
      const peers = (data && data.peers) ?? null
      const trimmedQuery = query.trim()
      const matchCount = trimmedQuery
        ? roots.reduce(
            (total, root) => total + (root.skills ?? []).filter((skill) => matches(skill, trimmedQuery)).length,
            0,
          )
        : 0

      const listChildren = [
        peers && Array.isArray(peers.peers) && peers.peers.length > 0
          ? h(PeerNotice, { key: 'peers', peers })
          : null,
        data
          ? h(
              'div',
              { className: 'dsh-skills-note', key: 'note' },
              `项目根 ${data.projectRoot} · 用户根 ${data.dshHome} · 共享根 ${data.agentsHome}（rank 越小优先级越高，同名技能只有最低 rank 生效）`,
            )
          : null,
        trimmedQuery
          ? h(
              'div',
              { className: 'dsh-skills-note', key: 'filter' },
              `筛选「${trimmedQuery}」：匹配 ${matchCount} 个技能`,
            )
          : null,
        installOpen
          ? h(InstallPanel, {
              key: 'install',
              onInstalled: reload,
              onClose: () => setInstallOpen(false),
            })
          : null,
        error
          ? h(
              'div',
              { className: 'dsh-skills-error', key: 'error' },
              `读取失败：${error}`,
              '\n',
              '确认 node 半边已启用（/skill-map/catalog.json 可访问）后重试。',
            )
          : null,
        phase === 'loading' && !data
          ? h('div', { className: 'dsh-skills-note', key: 'loading' }, '正在扫描磁盘…')
          : null,
        ...roots.map((root) => {
          const rootKey = `${root.rank}-${root.path}`
          return h(RootSection, {
            key: rootKey,
            root,
            query,
            onOpen: setSelected,
            expanded: expandedRoots[rootKey] === true,
            onToggle: () => setExpandedRoots((prev) => ({ ...prev, [rootKey]: !prev[rootKey] })),
          })
        }),
      ]

      return h(
        'div',
        { className: 'dsh-skills-panel', ref: panelRef },
        h(
          'div',
          { className: 'dsh-skills-headbar' },
          h(
            'div',
            { className: 'dsh-skills-head' },
            h(
              'div',
              { className: 'dsh-skills-title-row' },
              h(
                'span',
                { className: 'dsh-skills-title' },
                selected ? selected.name || selected.displayName || '技能详情' : '技能总览',
              ),
              h('span', { className: 'dsh-skills-ver' }, `v${VERSION}`),
            ),
            totals && !selected
              ? h(
                  'div',
                  { className: 'dsh-skills-stats' },
                  h(
                    'span',
                    { className: 'dsh-skills-stat active' },
                    h('i', { className: 'dsh-skills-dot' }),
                    `${totals.active} 生效`,
                  ),
                  h(
                    'span',
                    { className: 'dsh-skills-stat shadowed' },
                    h('i', { className: 'dsh-skills-dot' }),
                    `${totals.shadowed} 被遮蔽`,
                  ),
                  h(
                    'span',
                    { className: 'dsh-skills-stat invalid' },
                    h('i', { className: 'dsh-skills-dot' }),
                    `${totals.invalid} 无效`,
                  ),
                  h('span', { className: 'dsh-skills-stat' }, `${totals.existingRoots}/${totals.roots} 个目录存在`),
                  data && data.generatedAt
                    ? h('span', { className: 'dsh-skills-stamp' }, `更新于 ${formatClock(data.generatedAt)}`)
                    : null,
                )
              : null,
          ),
          selected
            ? h(
                'div',
                { className: 'dsh-skills-tools' },
                h('button', { className: 'dsh-skills-btn', onClick: () => setSelected(null) }, '← 返回总览'),
              )
            : h(
                'div',
                { className: 'dsh-skills-tools' },
                h(
                  'div',
                  { className: 'dsh-skills-search' },
                  h(
                    'svg',
                    {
                      width: 14,
                      height: 14,
                      viewBox: '0 0 16 16',
                      fill: 'none',
                      stroke: 'currentColor',
                      strokeWidth: 1.5,
                      strokeLinecap: 'round',
                      'aria-hidden': 'true',
                    },
                    h('circle', { cx: 7, cy: 7, r: 4.4 }),
                    h('path', { d: 'M10.4 10.4 14 14' }),
                  ),
                  h('input', {
                    className: 'dsh-skills-input',
                    value: query,
                    placeholder: '按名称或描述筛选…',
                    'aria-label': '按名称或描述筛选',
                    onChange: (event) => setQuery(event.target.value),
                  }),
                  query
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-skills-clear',
                          title: '清空筛选',
                          'aria-label': '清空筛选',
                          onClick: () => setQuery(''),
                        },
                        '×',
                      )
                    : null,
                ),
                h(
                  'button',
                  {
                    className: `dsh-skills-btn${installOpen ? '' : ' primary'}`,
                    onClick: () => setInstallOpen((open) => !open),
                  },
                  installOpen ? '收起安装' : '＋ 安装技能',
                ),
                h(
                  'button',
                  { className: 'dsh-skills-btn', onClick: reload, disabled: phase === 'loading' },
                  phase === 'loading' ? h('span', { className: 'dsh-skills-spin' }) : null,
                  '刷新',
                ),
              ),
        ),
        h(
          'div',
          { className: 'dsh-skills-body' },
          selected
            ? h(SkillDetail, {
                key: `${selected.key ?? selected.path}`,
                skill: selected,
                onChanged: reload,
              })
            : listChildren,
        ),
      )
    }

    /** Sidebar rail icon; receives { size, active } from the slot owner. */
    function SkillMapIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M2 4.2 8 1.8l6 2.4-6 2.4z' }),
        h('path', { d: 'M2 8.2 8 10.6l6-2.4' }),
        h('path', { d: 'M2 11.6 8 14l6-2.4' }),
      )
    }

    /**
     * Register the panel and its sidebar entry.
     * @param ctx - client root context.
     */
    function apply(ctx) {
      ensureCss()
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: PANEL_ID }, SkillMapPage),
      )
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: () => '技能' },
          SkillMapIcon,
        ),
      )
    }

    exports.PANEL_ID = PANEL_ID
    exports.apply = apply
    exports.inject = inject
    /** Exposed for scripts/smoke-client.mjs; the slot contract only reads apply/inject. */
    exports.internals = {
      SkillMapPage,
      SkillDetail,
      InstallPanel,
      RootSection,
      SkillRow,
      TagChips,
      PeerNotice,
      effectiveTags,
      toggleTagIn,
      formatBytes,
      formatTime,
      formatClock,
      highlight,
      matches,
      sourceLabel,
      PEER_KIND_LABEL,
      PAGE_SIZE,
      RELOAD_COOLDOWN_MS,
      CATALOG_URL,
      DETAIL_URL,
      TAGS_URL,
      SUMMARY_URL,
      GENERATE_URL,
      SAVE_URL,
      HISTORY_URL,
      RESTORE_URL,
      INSTALL_URL,
      INSTALL_PREVIEW_URL,
      INSTALL_OPTIONS_URL,
      readFileAsBase64,
      editability,
      opLabel,
      diffLines,
      VERSION,
      fitPanelHeight,
    }
    return module.exports
  },
})
