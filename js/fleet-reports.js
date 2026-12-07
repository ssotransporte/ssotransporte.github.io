// ============================================================
// SSOT · FROTA — RELATÓRIO DE OPERAÇÕES (v2.0)
// Um único modelo de relatório, organizado em seções:
//   resumo escrito · indicadores · gráficos · ranking de veículos ·
//   maiores gastos · pontos de atenção
// Filtros: período e veículo. Exporta CSV e PDF.
// (substitui as 10 sub-guias e o "Gráfico Dinâmico")
// ============================================================

import {
    showNotification, escapeHtml, parseDateSafe, downloadCSV, formatDate
} from './utils.js';
import { addHistory } from './history.js';

// Nome/logo de marca é opcional: sem o arquivo, aparece só o nome
let Brands = {
    brandLogoHtml: () => '',
    vehicleDisplayName: (n, p) => String(n || p || 'Veículo').trim()
};
import('./vehicle-brands.js')
    .then((m) => { Brands = m; })
    .catch((err) => console.warn('[FleetReports] marcas indisponíveis:', err));

// ============================================================
// ESTADO
// ============================================================
let _preset = 'all';                         // all | this-month | prev-month | 90d | year | custom
let _filters = { start: '', end: '', veiculo: '' };   // veiculo = id da opção (placa/nome normalizados)
let _report = null;                          // último relatório calculado
let _charts = [];
let _root = null;

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const COLS = {
    date: ['data', 'data_hora', 'date', 'dia', 'data_abastecimento', 'data_servico', 'data_viagem', 'data_saida'],
    money: ['valor_total', 'valor', 'total', 'custo', 'preco'],
    liters: ['litros', 'litro', 'qtd_litros', 'quantidade_litros'],
    vehicle: ['veiculo', 'placa', 'viatura', 'carro', 'veiculo_placa', 'frota'],
    desc: ['descricao', 'servico', 'tipo_servico', 'despesa', 'categoria', 'tipo', 'observacao'],
    kmIni: ['odometro_inicial', 'km_inicial', 'km_saida', 'odometro_saida', 'km_ini', 'odometro_de_saida', 'km_inicio', 'odometro_ini'],
    kmFin: ['odometro_final', 'km_final', 'km_chegada', 'km_retorno', 'odometro_chegada', 'km_fim', 'km_termino', 'odometro_fim'],
    kmDist: ['distancia', 'distancia_km', 'km_percorridos', 'km', 'kms', 'distancia_percorrida', 'km_percorrido'],
    destino: ['destino', 'destino_viagem', 'para', 'chegada', 'local_chegada', 'local_destino', 'ponto_de_chegada'],
    status: ['status']
};
const BAD_ANSWERS = ['nao', 'ruim', 'problema', 'defeito', 'falha', 'n', 'false', 'reprovado', 'avariado', 'quebrado', 'vazando'];

// ============================================================
// HELPERS
// ============================================================
const getData = () => window._fleetDataForCharts || {};

const nf = (n, d = 0) => (typeof n === 'number' && !isNaN(n)) ? n.toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d }) : '—';
const brl = (n) => (typeof n === 'number' && !isNaN(n)) ? n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—';

function normHeader(h) {
    return String(h || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}
const normKey = (v) => String(v == null ? '' : v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');

function colBy(headers, names, loose = true) {
    const keys = (headers || []).map(normHeader);
    for (const n of names) { const i = keys.indexOf(n); if (i >= 0) return i; }
    if (loose) for (const n of names) { const i = keys.findIndex(k => k.includes(n)); if (i >= 0) return i; }
    return -1;
}

function parseNumeric(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return isNaN(v) ? null : v;
    const cleaned = String(v).trim().replace(/[^\d,.\-]/g, '');
    if (!cleaned) return null;
    const num = cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned;
    const n = parseFloat(num);
    return isNaN(n) ? null : n;
}

function looseDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
    if (typeof v === 'number') {
        if (v > 20000 && v < 80000) {
            const d = new Date(Math.round((v - 25569) * 86400 * 1000));
            return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
        }
        return null;
    }
    const s = String(v).trim();
    const br = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2}))?/.exec(s);
    if (br) {
        let y = parseInt(br[3], 10); if (y < 100) y += 2000;
        const mo = parseInt(br[2], 10), da = parseInt(br[1], 10);
        if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
        const dt = new Date(y, mo - 1, da, parseInt(br[4] || '0', 10), parseInt(br[5] || '0', 10));
        return dt.getMonth() === mo - 1 ? dt : null;
    }
    return parseDateSafe(s);
}

const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const monthLabel = (k) => { const [y, m] = k.split('-'); return `${MESES[+m - 1]}/${y.slice(-2)}`; };
const pad = (n) => String(n).padStart(2, '0');
const toInputDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// ---- Veículos: mesmas opções (nome, marca) da guia Viagens ----
function vehicleOptions() {
    try { return (typeof window.getFleetVehicleOptions === 'function' ? window.getFleetVehicleOptions() : []) || []; }
    catch (e) { return []; }
}

function makeResolver(options) {
    const match = (n) => options.find(o => o.keys.some(k => k && (n === k || (k.length >= 5 && n.includes(k)))));
    return (raw) => {
        const t = String(raw == null ? '' : raw).trim();
        if (!t) return { label: 'Sem veículo', brand: '', id: 'sem-veiculo' };
        const o = match(normKey(t));
        if (o) return { label: o.label, brand: o.brand || '', id: o.id };
        return { label: Brands.vehicleDisplayName(t, t), brand: '', id: normKey(t) };
    };
}

// ============================================================
// PERÍODO
// ============================================================
function presetRange(preset) {
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth();
    switch (preset) {
        case 'this-month': return { start: new Date(y, m, 1), end: new Date(y, m + 1, 0, 23, 59, 59, 999) };
        case 'prev-month': return { start: new Date(y, m - 1, 1), end: new Date(y, m, 0, 23, 59, 59, 999) };
        case '90d': return { start: new Date(y, m, now.getDate() - 89), end: new Date(y, m, now.getDate(), 23, 59, 59, 999) };
        case 'year': return { start: new Date(y, 0, 1), end: new Date(y, 11, 31, 23, 59, 59, 999) };
        default: return { start: null, end: null };
    }
}

function currentRange() {
    if (_preset === 'custom') {
        return {
            start: _filters.start ? new Date(_filters.start + 'T00:00:00') : null,
            end: _filters.end ? new Date(_filters.end + 'T23:59:59.999') : null
        };
    }
    return presetRange(_preset);
}

function rangeLabel(r) {
    if (!r.start && !r.end) return 'Todo o período';
    if (r.start && r.end) return `${formatDate(r.start)} a ${formatDate(r.end)}`;
    return r.start ? `A partir de ${formatDate(r.start)}` : `Até ${formatDate(r.end)}`;
}

const inRange = (d, r) => {
    if (!r.start && !r.end) return true;
    if (!d) return false;
    if (r.start && d < r.start) return false;
    if (r.end && d > r.end) return false;
    return true;
};

// ============================================================
// CÁLCULO DO RELATÓRIO
// ============================================================
function topCount(items, limit = 6) {
    const map = new Map();
    items.forEach(raw => {
        const t = String(raw || '').trim().replace(/\s+/g, ' ');
        if (!t) return;
        const k = normKey(t);
        const cur = map.get(k);
        if (cur) cur.value++; else map.set(k, { label: t.length > 30 ? t.slice(0, 29) + '…' : t, value: 1 });
    });
    return Array.from(map.values()).sort((a, b) => b.value - a.value).slice(0, limit);
}

function buildReport() {
    const data = getData();
    const options = vehicleOptions();
    const resolve = makeResolver(options);
    const range = currentRange();
    const selected = _filters.veiculo ? options.find(o => o.id === _filters.veiculo) : null;

    const passVehicle = (res) => !selected || res.id === selected.id;

    const vehicles = new Map();    // id → agregados
    const touch = (res) => {
        if (!vehicles.has(res.id)) {
            vehicles.set(res.id, { id: res.id, label: res.label, brand: res.brand, km: 0, trips: 0, liters: 0, fuel: 0, serv: 0, desp: 0 });
        }
        return vehicles.get(res.id);
    };
    const months = new Map();      // 'YYYY-MM' → {km, fuel, serv, desp}
    const monthRow = (d) => {
        if (!d) return null;
        const k = monthKey(d);
        if (!months.has(k)) months.set(k, { km: 0, fuel: 0, serv: 0, desp: 0 });
        return months.get(k);
    };

    const spend = [];              // registros de gasto individuais (para "maiores gastos")
    const totals = { km: 0, trips: 0, fuelCount: 0, liters: 0, fuel: 0, servCount: 0, serv: 0, despCount: 0, desp: 0 };
    const destRaw = [];
    let checklistCount = 0, checklistProblems = 0;

    const sheetRows = (key, fn) => {
        const sh = data[key];
        if (!sh || !sh.headers || !sh.rows) return;
        const h = sh.headers;
        const c = {
            date: colBy(h, COLS.date), veh: colBy(h, COLS.vehicle, false), money: colBy(h, COLS.money),
            liters: colBy(h, COLS.liters), desc: colBy(h, COLS.desc), status: colBy(h, COLS.status, false),
            kmIni: colBy(h, COLS.kmIni), kmFin: colBy(h, COLS.kmFin), kmDist: colBy(h, COLS.kmDist), dest: colBy(h, COLS.destino, false)
        };
        const filtering = !!(range.start || range.end);
        sh.rows.forEach(row => {
            const d = c.date >= 0 ? looseDate(row[c.date]) : null;
            if (filtering && !inRange(d, range)) return;
            const res = resolve(c.veh >= 0 ? row[c.veh] : '');
            if (!passVehicle(res)) return;
            fn({ row, c, d, res, h });
        });
    };

    // --- Percursos / km ---
    sheetRows('percursos', ({ row, c, d, res }) => {
        let km = null;
        const dist = c.kmDist >= 0 ? parseNumeric(row[c.kmDist]) : null;
        if (dist !== null && dist >= 0) km = dist;
        else if (c.kmIni >= 0 && c.kmFin >= 0) {
            const a = parseNumeric(row[c.kmIni]), b = parseNumeric(row[c.kmFin]);
            if (a !== null && b !== null && b >= a) km = b - a;
        }
        if (c.dest >= 0) destRaw.push(row[c.dest]);
        if (km === null) return;
        const v = touch(res);
        v.km += km; v.trips++;
        totals.km += km; totals.trips++;
        const m = monthRow(d); if (m) m.km += km;
    });

    // --- Abastecimentos ---
    sheetRows('abastecimentos', ({ row, c, d, res }) => {
        const val = c.money >= 0 ? parseNumeric(row[c.money]) : null;
        const lit = c.liters >= 0 ? parseNumeric(row[c.liters]) : null;
        const v = touch(res);
        totals.fuelCount++;
        if (lit !== null) { v.liters += lit; totals.liters += lit; }
        if (val !== null) {
            v.fuel += val; totals.fuel += val;
            const m = monthRow(d); if (m) m.fuel += val;
            spend.push({ d, veh: res.label, kind: 'Abastecimento', desc: lit !== null ? `${nf(lit, 1)} litros` : '—', value: val });
        }
    });

    // --- Serviços ---
    sheetRows('servicos', ({ row, c, d, res }) => {
        const val = c.money >= 0 ? parseNumeric(row[c.money]) : null;
        const v = touch(res);
        totals.servCount++;
        if (val !== null) {
            v.serv += val; totals.serv += val;
            const m = monthRow(d); if (m) m.serv += val;
            spend.push({ d, veh: res.label, kind: 'Serviço', desc: c.desc >= 0 ? String(row[c.desc] ?? '').trim() || '—' : '—', value: val });
        }
    });

    // --- Despesas ---
    sheetRows('despesas', ({ row, c, d, res }) => {
        const val = c.money >= 0 ? parseNumeric(row[c.money]) : null;
        const v = touch(res);
        totals.despCount++;
        if (val !== null) {
            v.desp += val; totals.desp += val;
            const m = monthRow(d); if (m) m.desp += val;
            spend.push({ d, veh: res.label, kind: 'Despesa', desc: c.desc >= 0 ? String(row[c.desc] ?? '').trim() || '—' : '—', value: val });
        }
    });

    // --- Checklist ---
    sheetRows('checklist', ({ row, c, h }) => {
        checklistCount++;
        let bad = false;
        if (c.status >= 0) {
            const sk = normKey(row[c.status]);
            bad = BAD_ANSWERS.includes(sk) || sk.includes('problema');
        }
        if (!bad) {
            const meta = ['data', 'date', 'dia', 'hora', 'time', 'veiculo', 'placa', 'status', 'observacao', 'observacoes', 'obs', 'id'];
            bad = h.some((hd, i) => hd && !meta.includes(normHeader(hd)) && BAD_ANSWERS.includes(normKey(row[i])));
        }
        if (bad) checklistProblems++;
    });

    // --- Veículos sem movimento (só quando não há filtro de veículo) ---
    const idle = [];
    if (!selected) {
        options.forEach(o => { const v = vehicles.get(o.id); if (!v || (v.trips === 0 && v.km === 0)) idle.push(o.label); });
    }

    const cost = totals.fuel + totals.serv + totals.desp;
    const ranking = Array.from(vehicles.values())
        .map(v => {
            const total = v.fuel + v.serv + v.desp;
            return {
                ...v, total,
                costPerKm: v.km > 0 && total > 0 ? total / v.km : null,
                kmPerLiter: v.km > 0 && v.liters > 0 ? v.km / v.liters : null
            };
        })
        .filter(v => v.km > 0 || v.total > 0 || v.liters > 0)
        .sort((a, b) => (b.km - a.km) || (b.total - a.total));

    const monthKeys = Array.from(months.keys()).sort().slice(-12);
    spend.sort((a, b) => b.value - a.value);

    const report = {
        range, rangeText: rangeLabel(range), selected,
        vehiclesCount: selected ? 1 : options.length,
        totals: {
            ...totals, cost,
            costPerKm: totals.km > 0 && cost > 0 ? cost / totals.km : null,
            kmPerLiter: totals.km > 0 && totals.liters > 0 ? totals.km / totals.liters : null,
            pricePerLiter: totals.liters > 0 && totals.fuel > 0 ? totals.fuel / totals.liters : null
        },
        ranking,
        months: monthKeys.map(k => ({ key: k, label: monthLabel(k), ...months.get(k) })),
        destinos: topCount(destRaw, 6),
        topSpend: spend.slice(0, 8),
        checklist: { count: checklistCount, problems: checklistProblems },
        idle,
        generatedAt: new Date()
    };
    report.hasData = totals.trips > 0 || totals.fuelCount > 0 || totals.servCount > 0 || totals.despCount > 0;
    report.written = writeSummary(report);
    report.attention = buildAttention(report);
    return report;
}

// ============================================================
// TEXTO — resumo escrito e pontos de atenção
// ============================================================
function writeSummary(r) {
    const t = r.totals;
    const out = [];
    const who = r.selected ? `o veículo ${escapeHtml(r.selected.label)}` : 'a frota';

    if (t.trips > 0) {
        out.push(`No período (${escapeHtml(r.rangeText)}), ${who} percorreu <b>${nf(t.km, 1)} km</b> em <b>${nf(t.trips)} percurso${t.trips > 1 ? 's' : ''}</b>, média de ${nf(t.km / t.trips, 1)} km por percurso.`);
        const withKm = r.ranking.filter(v => v.km > 0);
        if (!r.selected && withKm.length > 1) {
            const top = withKm[0];
            out.push(`O veículo que mais rodou foi <b>${escapeHtml(top.label)}</b>, com ${nf(top.km, 1)} km (${nf((top.km / t.km) * 100, 0)}% do total).`);
        }
    } else {
        out.push(`Não há percursos com km registrados no período (${escapeHtml(r.rangeText)}).`);
    }

    if (t.fuelCount > 0) {
        out.push(`Foram feitos <b>${nf(t.fuelCount)} abastecimento${t.fuelCount > 1 ? 's' : ''}</b>${t.liters > 0 ? `, somando ${nf(t.liters, 1)} litros` : ''}${t.fuel > 0 ? ` e ${brl(t.fuel)}` : ''}${t.pricePerLiter ? ` (média de ${brl(t.pricePerLiter)} por litro)` : ''}.`);
    }
    if (t.servCount > 0 || t.despCount > 0) {
        const parts = [];
        if (t.servCount > 0) parts.push(`${nf(t.servCount)} serviço${t.servCount > 1 ? 's' : ''} (${brl(t.serv)})`);
        if (t.despCount > 0) parts.push(`${nf(t.despCount)} despesa${t.despCount > 1 ? 's' : ''} (${brl(t.desp)})`);
        out.push(`Também foram registrados ${parts.join(' e ')}.`);
    }
    if (t.cost > 0) {
        out.push(`O custo total foi de <b>${brl(t.cost)}</b>${t.costPerKm ? `, o equivalente a ${brl(t.costPerKm)} por km rodado` : ''}.`);
    }
    if (t.kmPerLiter) {
        out.push(`O consumo médio ficou em <b>${nf(t.kmPerLiter, 1)} km/L</b>.`);
    }
    if (r.months.length > 1) {
        const best = r.months.map(m => ({ ...m, total: m.fuel + m.serv + m.desp })).sort((a, b) => b.total - a.total)[0];
        if (best && best.total > 0) out.push(`O mês de maior gasto foi <b>${best.label}</b>, com ${brl(best.total)}.`);
    }
    if (r.topSpend.length) {
        const g = r.topSpend[0];
        out.push(`O maior gasto isolado foi ${g.kind.toLowerCase()} de <b>${brl(g.value)}</b> (${escapeHtml(g.veh)}${g.d ? ', ' + formatDate(g.d) : ''}).`);
    }
    return out;
}

function buildAttention(r) {
    const items = [];
    if (r.idle.length) {
        const shown = r.idle.slice(0, 5).map(escapeHtml).join(', ');
        items.push({ level: 'info', text: `<b>${r.idle.length} veículo${r.idle.length > 1 ? 's' : ''} sem percurso no período:</b> ${shown}${r.idle.length > 5 ? ' e outros' : ''}.` });
    }
    const withCost = r.ranking.filter(v => v.costPerKm);
    if (withCost.length > 1) {
        const worst = withCost.slice().sort((a, b) => b.costPerKm - a.costPerKm)[0];
        items.push({ level: 'warn', text: `<b>Maior custo por km:</b> ${escapeHtml(worst.label)}, com ${brl(worst.costPerKm)} por km.` });
    }
    const withEff = r.ranking.filter(v => v.kmPerLiter);
    if (withEff.length > 1) {
        const low = withEff.slice().sort((a, b) => a.kmPerLiter - b.kmPerLiter)[0];
        items.push({ level: 'info', text: `<b>Menor consumo:</b> ${escapeHtml(low.label)}, com ${nf(low.kmPerLiter, 1)} km/L.` });
    }
    if (r.checklist.problems > 0) {
        items.push({ level: 'bad', text: `<b>${nf(r.checklist.problems)} checklist${r.checklist.problems > 1 ? 's' : ''} com item não conforme</b> de ${nf(r.checklist.count)} no período.` });
    } else if (r.checklist.count > 0) {
        items.push({ level: 'ok', text: `Todos os ${nf(r.checklist.count)} checklists do período estão sem problemas.` });
    }
    if (!items.length) items.push({ level: 'ok', text: 'Nenhum ponto de atenção no período.' });
    return items;
}

// ============================================================
// RENDERIZAÇÃO
// ============================================================
function kpi(label, value, sub, cls) {
    return `<div class="fr-kpi ${cls || ''}"><span class="fr-kpi-label">${escapeHtml(label)}</span><b class="fr-kpi-value">${escapeHtml(value)}</b>${sub ? `<span class="fr-kpi-sub">${escapeHtml(sub)}</span>` : ''}</div>`;
}

function vehicleCell(v) {
    const logo = v.brand ? `<span class="fr-logo">${Brands.brandLogoHtml(v.brand)}</span>` : '';
    return `<span class="fr-veh">${logo}<span>${escapeHtml(v.label)}</span></span>`;
}

function renderPage(r) {
    if (!r.hasData) {
        return `<div class="fleet-empty-state">
            <svg class="si si-3x"><use href="#i-chart-bar"/></svg>
            <h3>Sem dados no período</h3>
            <p>Ajuste o período ou o veículo, ou confira se há registros nas guias da Frota.</p>
        </div>`;
    }
    const t = r.totals;

    const rankingRows = r.ranking.map((v, i) => `
        <tr>
            <td>${i + 1}º</td>
            <td>${vehicleCell(v)}</td>
            <td>${nf(v.trips)}</td>
            <td>${nf(v.km, 1)}</td>
            <td>${nf(v.liters, 1)}</td>
            <td>${brl(v.fuel)}</td>
            <td>${brl(v.serv)}</td>
            <td>${brl(v.desp)}</td>
            <td><b>${brl(v.total)}</b></td>
            <td>${v.costPerKm ? brl(v.costPerKm) : '—'}</td>
            <td>${v.kmPerLiter ? nf(v.kmPerLiter, 1) : '—'}</td>
        </tr>`).join('');

    const spendRows = r.topSpend.map(s => `
        <tr>
            <td>${s.d ? formatDate(s.d) : '—'}</td>
            <td>${escapeHtml(s.veh)}</td>
            <td>${escapeHtml(s.kind)}</td>
            <td>${escapeHtml(s.desc)}</td>
            <td><b>${brl(s.value)}</b></td>
        </tr>`).join('');

    return `
        <header class="fr-doc-head">
            <div>
                <h3>Relatório da Frota</h3>
                <p>${escapeHtml(r.rangeText)} · ${r.selected ? escapeHtml(r.selected.label) : 'Todos os veículos'}</p>
            </div>
            <small>Gerado em ${formatDate(r.generatedAt)}</small>
        </header>

        <section class="fr-section">
            <h4><span>1</span> Resumo do período</h4>
            <ul class="fr-written">${r.written.map(l => `<li>${l}</li>`).join('')}</ul>
        </section>

        <section class="fr-section">
            <h4><span>2</span> Indicadores</h4>
            <div class="fr-kpis">
                ${kpi('Veículos', nf(r.vehiclesCount), r.selected ? 'filtrado' : 'cadastrados')}
                ${kpi('Percursos', nf(t.trips), t.trips ? `${nf(t.km / t.trips, 1)} km por percurso` : '')}
                ${kpi('Km rodados', nf(t.km, 1), '', 'is-main')}
                ${kpi('Abastecimentos', nf(t.fuelCount), t.liters ? `${nf(t.liters, 1)} litros` : '')}
                ${kpi('Combustível', brl(t.fuel), t.pricePerLiter ? `${brl(t.pricePerLiter)} por litro` : '')}
                ${kpi('Serviços', brl(t.serv), `${nf(t.servCount)} registro${t.servCount !== 1 ? 's' : ''}`)}
                ${kpi('Despesas', brl(t.desp), `${nf(t.despCount)} registro${t.despCount !== 1 ? 's' : ''}`)}
                ${kpi('Custo total', brl(t.cost), '', 'is-main')}
                ${kpi('Custo por km', t.costPerKm ? brl(t.costPerKm) : '—')}
                ${kpi('Consumo médio', t.kmPerLiter ? `${nf(t.kmPerLiter, 1)} km/L` : '—')}
            </div>
        </section>

        <section class="fr-section">
            <h4><span>3</span> Gráficos</h4>
            <div class="fr-charts">
                <figure class="fr-chart"><figcaption>Km por veículo</figcaption><div class="fr-canvas"><canvas id="frc-km"></canvas></div></figure>
                <figure class="fr-chart"><figcaption>Custos por categoria</figcaption><div class="fr-canvas"><canvas id="frc-custos"></canvas></div></figure>
                <figure class="fr-chart fr-wide"><figcaption>Custo mensal (R$)</figcaption><div class="fr-canvas"><canvas id="frc-mensal"></canvas></div></figure>
                <figure class="fr-chart"><figcaption>Km rodados por mês</figcaption><div class="fr-canvas"><canvas id="frc-kmmes"></canvas></div></figure>
                <figure class="fr-chart"><figcaption>Consumo médio (km/L)</figcaption><div class="fr-canvas"><canvas id="frc-consumo"></canvas></div></figure>
                <figure class="fr-chart fr-wide"><figcaption>Destinos mais frequentes</figcaption><div class="fr-canvas"><canvas id="frc-destinos"></canvas></div></figure>
            </div>
        </section>

        <section class="fr-section">
            <h4><span>4</span> Ranking de veículos</h4>
            ${r.ranking.length ? `
            <div class="fr-table-wrap">
                <table class="fr-table">
                    <thead><tr><th>#</th><th>Veículo</th><th>Percursos</th><th>Km</th><th>Litros</th><th>Combustível</th><th>Serviços</th><th>Despesas</th><th>Custo total</th><th>R$/km</th><th>km/L</th></tr></thead>
                    <tbody>${rankingRows}</tbody>
                </table>
            </div>` : '<p class="fr-muted">Sem dados por veículo no período.</p>'}
        </section>

        <section class="fr-section">
            <h4><span>5</span> Maiores gastos</h4>
            ${r.topSpend.length ? `
            <div class="fr-table-wrap">
                <table class="fr-table">
                    <thead><tr><th>Data</th><th>Veículo</th><th>Tipo</th><th>Descrição</th><th>Valor</th></tr></thead>
                    <tbody>${spendRows}</tbody>
                </table>
            </div>` : '<p class="fr-muted">Nenhum gasto com valor registrado no período.</p>'}
        </section>

        <section class="fr-section">
            <h4><span>6</span> Pontos de atenção</h4>
            <ul class="fr-attention">${r.attention.map(a => `<li class="${a.level}">${a.text}</li>`).join('')}</ul>
        </section>
    `;
}

// ---- Gráficos (Chart.js) ----
function destroyCharts() {
    _charts.forEach(c => { try { c.destroy(); } catch (e) {} });
    _charts = [];
}

function themeColor() {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim();
    return v || '#3498db';
}

function placeholder(id, msg) {
    const box = document.getElementById(id)?.parentElement;
    if (box) box.innerHTML = `<div class="fr-chart-empty">${escapeHtml(msg)}</div>`;
}

function drawCharts(r) {
    destroyCharts();
    const ids = ['frc-km', 'frc-custos', 'frc-mensal', 'frc-kmmes', 'frc-consumo', 'frc-destinos'];
    if (!window.Chart) {
        ids.forEach(id => placeholder(id, 'Biblioteca de gráficos não carregada.'));
        return;
    }

    const primary = themeColor();
    const PAL = [primary, '#16a085', '#d68910', '#8e44ad', '#2c3e50', '#c0392b', '#27ae60', '#7f8c8d'];
    const grid = 'rgba(120,130,145,0.18)';
    const text = '#33414f';
    const base = { responsive: true, maintainAspectRatio: false, animation: { duration: 350 } };
    const make = (id, cfg) => {
        const el = document.getElementById(id);
        if (!el) return;
        _charts.push(new window.Chart(el, cfg));
    };
    const scale = (extra = {}) => ({ ticks: { color: text, font: { size: 11 } }, grid: { color: grid }, ...extra });

    // Km por veículo
    const kmList = r.ranking.filter(v => v.km > 0).slice(0, 10);
    if (kmList.length) {
        make('frc-km', {
            type: 'bar',
            data: { labels: kmList.map(v => v.label), datasets: [{ data: kmList.map(v => Math.round(v.km * 10) / 10), backgroundColor: kmList.map((_, i) => PAL[i % PAL.length]), borderRadius: 5 }] },
            options: { ...base, indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: scale(), y: scale({ grid: { display: false } }) } }
        });
    } else placeholder('frc-km', 'Sem km no período.');

    // Custos por categoria
    const t = r.totals;
    if (t.cost > 0) {
        make('frc-custos', {
            type: 'doughnut',
            data: { labels: ['Combustível', 'Serviços', 'Despesas'], datasets: [{ data: [t.fuel, t.serv, t.desp].map(v => Math.round(v * 100) / 100), backgroundColor: ['#d68910', primary, '#8e44ad'], borderWidth: 2, borderColor: '#fff' }] },
            options: { ...base, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { color: text, boxWidth: 12 } }, tooltip: { callbacks: { label: (c) => ` ${c.label}: ${brl(c.parsed)}` } } } }
        });
    } else placeholder('frc-custos', 'Sem custos no período.');

    // Custo mensal (empilhado)
    if (r.months.length) {
        make('frc-mensal', {
            type: 'bar',
            data: {
                labels: r.months.map(m => m.label),
                datasets: [
                    { label: 'Combustível', data: r.months.map(m => Math.round(m.fuel * 100) / 100), backgroundColor: '#d68910', borderRadius: 3 },
                    { label: 'Serviços', data: r.months.map(m => Math.round(m.serv * 100) / 100), backgroundColor: primary, borderRadius: 3 },
                    { label: 'Despesas', data: r.months.map(m => Math.round(m.desp * 100) / 100), backgroundColor: '#8e44ad', borderRadius: 3 }
                ]
            },
            options: { ...base, plugins: { legend: { position: 'bottom', labels: { color: text, boxWidth: 12 } }, tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${brl(c.parsed.y)}` } } }, scales: { x: scale({ stacked: true, grid: { display: false } }), y: scale({ stacked: true, beginAtZero: true }) } }
        });
    } else placeholder('frc-mensal', 'Sem datas nos registros para montar o mensal.');

    // Km por mês
    if (r.months.some(m => m.km > 0)) {
        make('frc-kmmes', {
            type: 'line',
            data: { labels: r.months.map(m => m.label), datasets: [{ data: r.months.map(m => Math.round(m.km * 10) / 10), borderColor: primary, backgroundColor: primary + '22', fill: true, tension: 0.3, pointRadius: 3 }] },
            options: { ...base, plugins: { legend: { display: false } }, scales: { x: scale({ grid: { display: false } }), y: scale({ beginAtZero: true }) } }
        });
    } else placeholder('frc-kmmes', 'Sem km por mês.');

    // Consumo médio
    const cons = r.ranking.filter(v => v.kmPerLiter).slice(0, 10);
    if (cons.length) {
        make('frc-consumo', {
            type: 'bar',
            data: { labels: cons.map(v => v.label), datasets: [{ data: cons.map(v => Math.round(v.kmPerLiter * 10) / 10), backgroundColor: '#16a085', borderRadius: 5 }] },
            options: { ...base, plugins: { legend: { display: false } }, scales: { x: scale({ grid: { display: false } }), y: scale({ beginAtZero: true }) } }
        });
    } else placeholder('frc-consumo', 'Precisa de km e litros no mesmo veículo.');

    // Destinos
    if (r.destinos.length) {
        make('frc-destinos', {
            type: 'bar',
            data: { labels: r.destinos.map(d => d.label), datasets: [{ data: r.destinos.map(d => d.value), backgroundColor: r.destinos.map((_, i) => PAL[i % PAL.length]), borderRadius: 5 }] },
            options: { ...base, indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: scale({ beginAtZero: true, ticks: { precision: 0, color: text } }), y: scale({ grid: { display: false } }) } }
        });
    } else placeholder('frc-destinos', 'Sem destinos nos percursos do período.');
}

// ============================================================
// PAINEL PRINCIPAL
// ============================================================
const PRESETS = [
    ['all', 'Tudo'], ['this-month', 'Mês atual'], ['prev-month', 'Mês anterior'], ['90d', 'Últimos 90 dias'], ['year', 'Ano atual'], ['custom', 'Personalizado']
];

export function initFleetReports(container) {
    const el = typeof container === 'string'
        ? document.querySelector(container)
        : container || document.getElementById('frota-panels');
    if (!el) return;
    _root = el;
    destroyCharts();

    const options = vehicleOptions();
    if (_filters.veiculo && !options.some(o => o.id === _filters.veiculo)) _filters.veiculo = '';

    el.innerHTML = `
        <div class="card card-elevated fr-card">
            <div class="card-header">
                <div class="card-header-title">
                    <svg class="si si-fw"><use href="#i-chart-bar"/></svg>
                    <h2>Relatório da Frota</h2>
                </div>
                <div class="action-buttons">
                    <button class="btn btn-success btn-sm" id="fr-csv" type="button"><svg class="si"><use href="#i-file-excel"/></svg> CSV</button>
                    <button class="btn btn-danger btn-sm" id="fr-pdf" type="button"><svg class="si"><use href="#i-file-pdf"/></svg> PDF</button>
                </div>
            </div>
            <div class="card-body">
                <div class="fr-filters">
                    <div class="fr-presets" id="fr-presets">
                        ${PRESETS.map(([k, l]) => `<button type="button" class="fr-chip ${_preset === k ? 'active' : ''}" data-preset="${k}">${l}</button>`).join('')}
                    </div>
                    <div class="fr-filter-row">
                        <div class="form-group fr-dates" id="fr-dates" style="${_preset === 'custom' ? '' : 'display:none;'}">
                            <label for="fr-start">De</label>
                            <input type="date" id="fr-start" class="form-control" value="${escapeHtml(_filters.start)}">
                            <label for="fr-end">Até</label>
                            <input type="date" id="fr-end" class="form-control" value="${escapeHtml(_filters.end)}">
                        </div>
                        <div class="form-group fr-vehicle">
                            <label for="fr-veiculo">Veículo</label>
                            <select id="fr-veiculo" class="form-control">
                                <option value="">Todos os veículos</option>
                                ${options.map(o => `<option value="${escapeHtml(o.id)}" ${_filters.veiculo === o.id ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
                            </select>
                        </div>
                    </div>
                </div>
                <div id="fleet-report-page" class="fr-page"></div>
            </div>
        </div>
    `;

    el.querySelectorAll('[data-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            _preset = btn.getAttribute('data-preset');
            el.querySelectorAll('[data-preset]').forEach(b => b.classList.toggle('active', b === btn));
            const dates = document.getElementById('fr-dates');
            if (dates) dates.style.display = _preset === 'custom' ? '' : 'none';
            if (_preset !== 'custom') {
                const r = presetRange(_preset);
                _filters.start = r.start ? toInputDate(r.start) : '';
                _filters.end = r.end ? toInputDate(r.end) : '';
                const s = document.getElementById('fr-start'); if (s) s.value = _filters.start;
                const e = document.getElementById('fr-end'); if (e) e.value = _filters.end;
            }
            refresh();
        });
    });
    ['fr-start', 'fr-end'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', () => {
            _filters.start = document.getElementById('fr-start')?.value || '';
            _filters.end = document.getElementById('fr-end')?.value || '';
            refresh();
        });
    });
    document.getElementById('fr-veiculo')?.addEventListener('change', (e) => {
        _filters.veiculo = e.target.value;
        refresh();
    });
    document.getElementById('fr-csv')?.addEventListener('click', fleetReportExportCSV);
    document.getElementById('fr-pdf')?.addEventListener('click', fleetReportExportPDF);

    refresh();
}

function refresh() {
    const page = document.getElementById('fleet-report-page');
    if (!page) return;
    destroyCharts();
    _report = buildReport();
    page.innerHTML = renderPage(_report);
    if (_report.hasData) drawCharts(_report);
}

// ============================================================
// EXPORTAÇÃO
// ============================================================
export function fleetReportExportCSV() {
    if (!_report || !_report.ranking.length) {
        showNotification('Exportação', 'Não há dados no período para exportar.', 'warning');
        return;
    }
    const rows = _report.ranking.map((v, i) => ({
        'Posição': i + 1,
        'Veículo': v.label,
        'Percursos': v.trips,
        'Km': Math.round(v.km * 10) / 10,
        'Litros': Math.round(v.liters * 10) / 10,
        'Combustível (R$)': Math.round(v.fuel * 100) / 100,
        'Serviços (R$)': Math.round(v.serv * 100) / 100,
        'Despesas (R$)': Math.round(v.desp * 100) / 100,
        'Custo total (R$)': Math.round(v.total * 100) / 100,
        'R$/km': v.costPerKm ? Math.round(v.costPerKm * 100) / 100 : '',
        'km/L': v.kmPerLiter ? Math.round(v.kmPerLiter * 10) / 10 : ''
    }));
    downloadCSV(rows, 'frota_relatorio');
    addHistory('Relatório de Frota', '-', `CSV · ${_report.rangeText}`).catch(() => {});
}

export async function fleetReportExportPDF() {
    const page = document.getElementById('fleet-report-page');
    if (!page || !_report || !_report.hasData) {
        showNotification('PDF', 'Não há dados no período para gerar o PDF.', 'warning');
        return;
    }
    if (typeof window.html2pdf === 'undefined') {
        showNotification('PDF', 'Biblioteca de PDF não carregada. Recarregue a página.', 'danger');
        return;
    }

    const btn = document.getElementById('fr-pdf');
    const original = btn?.innerHTML;
    if (btn) { btn.disabled = true; btn.textContent = 'Gerando...'; }
    page.classList.add('fr-pdf-mode');

    try {
        await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
        await window.html2pdf().set({
            margin: [8, 8, 10, 8],
            filename: `SSOT-Relatorio-Frota-${new Date().toISOString().slice(0, 10)}.pdf`,
            image: { type: 'jpeg', quality: 0.96 },
            html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', logging: false },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
            pagebreak: { mode: ['css', 'legacy'], avoid: ['.fr-section', '.fr-chart', '.fr-kpis'] }
        }).from(page).save();
        addHistory('Relatório de Frota', '-', `PDF · ${_report.rangeText}`).catch(() => {});
    } catch (err) {
        console.error('[FleetReports] pdf:', err);
        showNotification('PDF', 'Não foi possível gerar o PDF.', 'danger');
    } finally {
        page.classList.remove('fr-pdf-mode');
        if (btn) { btn.disabled = false; btn.innerHTML = original; }
    }
}

// Compatibilidade com chamadas antigas
export function fleetReportApply() { refresh(); }
export function fleetReportClear() {
    _preset = 'all';
    _filters = { start: '', end: '', veiculo: '' };
    if (_root) initFleetReports(_root);
}

window.initFleetReports = initFleetReports;
window.fleetReportApply = fleetReportApply;
window.fleetReportClear = fleetReportClear;
window.fleetReportExportCSV = fleetReportExportCSV;
window.fleetReportExportPDF = fleetReportExportPDF;
