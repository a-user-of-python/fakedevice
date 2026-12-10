#!/usr/bin/env node
// Renders docs/MANUAL.md into docs/index.html between the MANUAL markers. Handles the small markdown subset the manual uses.
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../docs/', import.meta.url);
const md = readFileSync(new URL('MANUAL.md', root), 'utf8').split('\n');
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inl = (t) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*\s][^*]*)\*/g, '<i>$1</i>').replace(/\\\|/g, '|');
const slug = (t) => 'man-' + t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
let out = [], i = 0, toc = [];
const cells = (l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
while (i < md.length) {
  const l = md[i];
  if (!l.trim()) { i++; continue; }
  let m;
  if ((m = l.match(/^(#{1,3}) (.*)/))) { const n = m[1].length; if (n === 1) { i++; continue; } const id = slug(m[2]); if (n === 2) toc.push([id, m[2]]); out.push(`<h${n + 1 > 4 ? 4 : n + 1} id="${id}" class="man-h">${inl(m[2])}</h${n + 1 > 4 ? 4 : n + 1}>`); i++; continue; }
  if (l.startsWith('|')) { const rows = []; while (i < md.length && md[i].startsWith('|')) { rows.push(md[i]); i++; } const head = cells(rows[0]), body = rows.slice(2).map(cells); out.push('<table class="dbg"><tr>' + head.map((c) => `<th>${inl(c)}</th>`).join('') + '</tr>' + body.map((r) => '<tr>' + r.map((c) => `<td>${inl(c)}</td>`).join('') + '</tr>').join('') + '</table>'); continue; }
  if (/^\d+\. /.test(l) || l.startsWith('- ')) { const ord = /^\d/.test(l), items = []; while (i < md.length && (ord ? /^\d+\. /.test(md[i]) : md[i].startsWith('- '))) { items.push(md[i].replace(/^(\d+\.|-) /, '')); i++; } out.push((ord ? '<ol>' : '<ul>') + items.map((t) => `<li>${inl(t)}</li>`).join('') + (ord ? '</ol>' : '</ul>')); continue; }
  if (l.startsWith('> ')) { const q = []; while (i < md.length && md[i].startsWith('> ')) { q.push(md[i].slice(2)); i++; } out.push(`<p class="man-note">${inl(q.join(' '))}</p>`); continue; }
  const p = []; while (i < md.length && md[i].trim() && !/^(#|\||- |\d+\. |> )/.test(md[i])) { p.push(md[i]); i++; } out.push(`<p>${inl(p.join(' '))}</p>`);
}
const html = '<div class="man-toc">' + toc.map(([id, t]) => `<a href="#${id}" data-doc="manual">${esc(t.replace(/^\d+\.\s*/, ''))}</a>`).join('') + '</div>\n<div class="man-body">\n' + out.join('\n') + '\n</div>';
const pf = new URL('index.html', root); let page = readFileSync(pf, 'utf8');
const a = page.indexOf('<!--MANUAL:START-->'), b = page.indexOf('<!--MANUAL:END-->');
if (a < 0 || b < 0) { console.error('markers missing in docs/index.html'); process.exit(1); }
page = page.slice(0, a + 19) + '\n' + html + '\n' + page.slice(b);
writeFileSync(pf, page); console.log('manual rendered:', out.length, 'blocks,', toc.length, 'sections');
