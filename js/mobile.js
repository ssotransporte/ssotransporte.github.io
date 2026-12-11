// ============================================================
// SSOT - AJUSTES PARA CELULAR (v1.0)
// No celular as tabelas viram "cartões" (um bloco por linha). Para isso cada
// célula precisa saber o nome da sua coluna: este arquivo coloca o título
// do cabeçalho (data-label) em cada célula e acompanha as tabelas que o
// sistema redesenha (busca, filtros, tempo real).
// O visual em si está no style.css (seção "v20.7 — CELULAR").
// ============================================================

const SELECTOR = 'table.table:not(.frota-data-table)';

function labelTable(table) {
    const ths = Array.from(table.querySelectorAll('thead th')).map(th => (th.textContent || '').trim());
    if (!ths.length) return;

    table.querySelectorAll('tbody tr').forEach(tr => {
        const cells = Array.from(tr.children);
        if (cells.length === 1 && cells[0].hasAttribute('colspan')) return;   // linha "nenhum registro"
        cells.forEach((td, i) => {
            if (td.tagName !== 'TD') return;
            const label = ths[i] || '';
            if (td.getAttribute('data-label') !== label) td.setAttribute('data-label', label);
        });
    });
}

let _started = false;

export function initMobile() {
    if (_started) return;
    _started = true;

    document.querySelectorAll(SELECTOR).forEach(labelTable);

    const pending = new Set();
    let scheduled = false;
    const flush = () => {
        scheduled = false;
        pending.forEach(labelTable);
        pending.clear();
    };

    new MutationObserver((mutations) => {
        mutations.forEach(m => {
            const node = m.target.nodeType === 1 ? m.target : m.target.parentElement;
            const table = node && node.closest ? node.closest(SELECTOR) : null;
            if (table) pending.add(table);
        });
        if (pending.size && !scheduled) {
            scheduled = true;
            requestAnimationFrame(flush);
        }
    }).observe(document.body, { childList: true, subtree: true });
}