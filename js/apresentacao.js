// ============================================================
// SSOT - APRESENTAÇÃO (v1.0)
// Gera uma apresentação de slides (.pptx) com os números do SSOT:
//   capa · texto · total de solicitações · solicitações por mês/semana ·
//   atendidas × recusadas · destinos · setores · RESUMO DA FROTA · km por veículo ·
//   rotas · abastecimentos · custos · ranking de veículos · encerramento
//
// - Dados de solicitações: Requests.getRequests() (tempo real)
// - Dados da Frota: nó "fleet" do Firebase (Percursos, Abastecimentos,
//   Serviços, Despesas e Veículos)
// - Pré-visualização em HTML + exportação nativa com PptxGenJS
//   (gráficos editáveis dentro do PowerPoint)
// ============================================================

import {
    ref, get
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

import { showNotification, escapeHtml, parseDateSafe, formatDate, debounce } from './utils.js';
import { sstAlert } from './dialogs.js';
import { addHistory } from './history.js';
import { getRequests } from './requests.js';
import { APP_VERSION } from './config.js';

// ============================================================
// CONSTANTES
// ============================================================
const ATENDIDAS = ['aprovada', 'em-andamento', 'concluida'];
const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const COLOR = {
    navy: '1E3A5F', blue: '3498DB', green: '27AE60', red: 'C0392B',
    amber: 'D68910', gray: '95A5A6', teal: '1ABC9C', purple: '9B59B6',
    text: '2C3E50', muted: '7F8C8D', light: 'F4F7FA', white: 'FFFFFF', line: 'DDE3EA'
};
const BAR_PALETTE = [COLOR.blue, COLOR.teal, COLOR.green, COLOR.amber, COLOR.purple, COLOR.navy, COLOR.red, COLOR.gray];

const DEFAULT_TITLE = 'SSOT — Transporte em números';
const DEFAULT_SUBTITLE = 'Sistema de Solicitações e Operações de Transporte';
const DEFAULT_TEXT =
    'O SSOT reúne em um só lugar o pedido, a aprovação e o acompanhamento das viagens, ' +
    'além do controle da frota. Esta apresentação resume os números do período selecionado: ' +
    'volume de solicitações, quantas foram atendidas ou recusadas e quanto cada veículo rodou.';

// Colunas da planilha de Percursos (mesmos apelidos usados na Frota)
const VIAGEM_ALIASES = {
    odometro_inicial: ['odometro_inicial', 'km_inicial', 'km_saida', 'odometro_saida', 'km_ini', 'odometro_de_saida', 'km_inicio', 'odometro_ini', 'km_ini_', 'km_inicial_saida'],
    odometro_final:   ['odometro_final', 'km_final', 'km_chegada', 'km_retorno', 'odometro_chegada', 'km_fim', 'km_termino', 'odometro_fim', 'km_fin', 'km_final_chegada'],
    distancia_km:     ['distancia', 'distancia_km', 'km_percorridos', 'km', 'kms', 'distancia_percorrida', 'km_percorrido'],
    data:             ['data', 'data_viagem', 'data_saida', 'data_de_saida', 'dt', 'data_partida', 'data_do_percurso', 'data_ini'],
    veiculo:          ['veiculo', 'placa', 'viatura', 'carro', 'veiculo_placa', 'frota'],
    destino:          ['destino', 'destino_viagem', 'para', 'chegada', 'local_chegada', 'local_destino', 'ponto_de_chegada']
};

const VEH_NAME_COLS = ['nome', 'apelido', 'modelo', 'veiculo', 'descricao', 'marca_modelo', 'modelo_veiculo'];
const DATE_COLS = ['data', 'data_hora', 'date', 'dia', 'data_abastecimento', 'data_servico', 'data_viagem', 'data_saida'];
const MONEY_COLS = ['valor_total', 'valor', 'total', 'custo', 'preco'];
const LITERS_COLS = ['litros', 'litro', 'qtd_litros', 'quantidade_litros'];

// ============================================================
// ESTADO
// ============================================================
let _db = null;
let _currentUser = null;
let _bound = false;
let _period = 'prev-month';
let _fleet = null;
let _fleetLoadedAt = 0;
let _fleetError = '';
let _slides = [];
let _ctx = null;
const _selection = {};   // id -> true/false (escolha manual do usuário)

export function setApresentacaoContext(db, currentUser) {
    _db = db;
    _currentUser = currentUser;
}

// ============================================================
// HELPERS DE FORMATAÇÃO / DATA / NÚMERO
// ============================================================
const nf = (n, digits = 0) =>
    (typeof n === 'number' && !isNaN(n))
        ? n.toLocaleString('pt-BR', { maximumFractionDigits: digits })
        : '—';

const pct = (n) => (n == null ? '—' : `${Math.round(n * 100)}%`);

const brl = (n) => (typeof n === 'number' && !isNaN(n))
    ? n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : '—';

function brlCompact(n) {
    if (typeof n !== 'number' || isNaN(n)) return '—';
    if (n >= 1e6) return `R$ ${nf(n / 1e6, 1)} mi`;
    if (n >= 1e4) return `R$ ${nf(n / 1e3, 1)} mil`;
    return brl(n);
}

function capitalize(s) {
    s = String(s || '');
    return s.charAt(0).toUpperCase() + s.slice(1);
}

function truncate(s, max) {
    s = String(s == null ? '' : s).trim();
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function normalizeKey(h) {
    return String(h || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

function groupKey(s) {
    return String(s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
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

// Aceita ISO, dd/mm/aaaa [hh:mm], Date e número serial do Excel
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
        let y = parseInt(br[3], 10);
        if (y < 100) y += 2000;
        const mo = parseInt(br[2], 10), da = parseInt(br[1], 10);
        if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
        const dt = new Date(y, mo - 1, da, parseInt(br[4] || '0', 10), parseInt(br[5] || '0', 10));
        return dt.getMonth() === mo - 1 ? dt : null;   // rejeita 31/02 etc.
    }
    return parseDateSafe(s);
}

function toArray(v) {
    if (!v) return [];
    if (Array.isArray(v)) return v;
    if (typeof v === 'object') {
        return Object.keys(v)
            .filter(k => /^\d+$/.test(k))
            .map(k => parseInt(k, 10))
            .sort((a, b) => a - b)
            .map(k => v[k]);
    }
    return [];
}

// ============================================================
// PERÍODO
// ============================================================
function getRange() {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const monthLabel = (d) => capitalize(d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }));

    if (_period === 'all') {
        return { start: null, end: null, label: 'Todo o período', mode: 'all' };
    }

    if (_period === 'this-month') {
        const start = new Date(y, m, 1, 0, 0, 0, 0);
        const end = new Date(y, m + 1, 0, 23, 59, 59, 999);
        return { start, end, label: monthLabel(start), mode: 'month' };
    }

    if (_period === 'custom') {
        const ini = document.getElementById('pres-start')?.value;
        const fim = document.getElementById('pres-end')?.value;
        const start = ini ? new Date(ini + 'T00:00:00') : null;
        const end = fim ? new Date(fim + 'T23:59:59.999') : null;
        let label = 'Período personalizado';
        if (start && end) label = `${formatDate(start)} a ${formatDate(end)}`;
        else if (start) label = `A partir de ${formatDate(start)}`;
        else if (end) label = `Até ${formatDate(end)}`;
        const sameMonth = start && end && start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth();
        return { start, end, label, mode: sameMonth ? 'month' : 'custom' };
    }

    // mês anterior (padrão)
    const start = new Date(y, m - 1, 1, 0, 0, 0, 0);
    const end = new Date(y, m, 0, 23, 59, 59, 999);
    return { start, end, label: monthLabel(start), mode: 'month' };
}

function inRange(d, range) {
    if (!range.start && !range.end) return true;
    if (!d) return false;
    if (range.start && d < range.start) return false;
    if (range.end && d > range.end) return false;
    return true;
}

// Data de criação da solicitação (dataSolicitacao não é alterada ao mudar status)
function requestMoment(r) {
    return looseDate(r.dataSolicitacao) || parseDateSafe(r.timestamp) || parseDateSafe(r.saida);
}

// ============================================================
// ESTATÍSTICAS — SOLICITAÇÕES
// ============================================================
function topList(items, getLabel, limit = 5) {
    const map = new Map();
    items.forEach(r => {
        const raw = String(getLabel(r) || '').trim().replace(/\s+/g, ' ');
        if (!raw) return;
        const key = groupKey(raw);
        const cur = map.get(key);
        if (cur) cur.value++;
        else map.set(key, { label: raw, value: 1 });
    });
    return Array.from(map.values())
        .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
        .slice(0, limit)
        .map(x => ({ label: truncate(x.label, 30), value: x.value }));
}

function buildTimeSeries(list, range) {
    const dated = list.map(r => ({ r, d: requestMoment(r) })).filter(x => x.d);
    if (!dated.length) return { mode: 'mes', labels: [], values: [] };

    // período de um único mês → semanas do mês
    if (range.mode === 'month') {
        const buckets = [0, 0, 0, 0];
        dated.forEach(({ d }) => { buckets[Math.min(3, Math.floor((d.getDate() - 1) / 7))]++; });
        const ref = range.start || dated[0].d;
        const last = new Date(ref.getFullYear(), ref.getMonth() + 1, 0).getDate();
        return {
            mode: 'semana',
            labels: ['Dias 1–7', 'Dias 8–14', 'Dias 15–21', `Dias 22–${last}`],
            values: buckets
        };
    }

    // vários meses → um ponto por mês (máx. 12, os mais recentes)
    const counts = new Map();
    let min = null, max = null;
    dated.forEach(({ d }) => {
        const idx = d.getFullYear() * 12 + d.getMonth();
        counts.set(idx, (counts.get(idx) || 0) + 1);
        if (min === null || idx < min) min = idx;
        if (max === null || idx > max) max = idx;
    });
    if (range.start) min = Math.min(min, range.start.getFullYear() * 12 + range.start.getMonth());
    if (range.end) max = Math.max(max, range.end.getFullYear() * 12 + range.end.getMonth());
    if (max - min > 11) min = max - 11;

    const labels = [], values = [];
    for (let i = min; i <= max; i++) {
        labels.push(`${MESES_CURTOS[i % 12]}/${String(Math.floor(i / 12)).slice(-2)}`);
        values.push(counts.get(i) || 0);
    }
    return { mode: 'mes', labels, values };
}

function computeRequestStats(range) {
    const all = getRequests() || [];
    const list = all.filter(r => inRange(requestMoment(r), range));

    const count = (fn) => list.filter(fn).length;
    const atendidas = count(r => ATENDIDAS.includes(r.status));
    const recusadas = count(r => r.status === 'recusada');
    const canceladas = count(r => r.status === 'cancelada');
    const pendentes = list.length - atendidas - recusadas - canceladas;
    const decididas = atendidas + recusadas;

    return {
        total: list.length,
        atendidas, recusadas, canceladas, pendentes,
        taxa: decididas > 0 ? atendidas / decididas : null,
        series: buildTimeSeries(list, range),
        destinos: topList(list, r => r.destino),
        setores: topList(list, r => r.setor)
    };
}

// ============================================================
// ESTATÍSTICAS — DADOS DA FROTA
// ============================================================
// Procura a coluna: nome exato (na ordem dada) e, se não achar, "contém"
function colBy(headers, names, loose = true) {
    const keys = (headers || []).map(normalizeKey);
    for (const n of names) { const i = keys.indexOf(n); if (i >= 0) return i; }
    if (loose) for (const n of names) { const i = keys.findIndex(k => k.includes(n)); if (i >= 0) return i; }
    return -1;
}

// Junta "placa" e "nome" do cadastro para o mesmo veículo ter o mesmo nome em todos os slides
function makeVehicleResolver() {
    const sh = _fleet?.veiculos;
    const list = [];
    if (sh && sh.rows.length) {
        const h = sh.headers;
        const iPlaca = colBy(h, ['placa'], false);
        const iNome = colBy(h, VEH_NAME_COLS, false);
        sh.rows.forEach(r => {
            const placa = iPlaca >= 0 ? String(r[iPlaca] ?? '').trim() : '';
            const nome = iNome >= 0 ? String(r[iNome] ?? '').trim() : '';
            const label = [nome, placa].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · ');
            if (!label) return;
            const keys = [groupKey(placa).replace(/[^a-z0-9]/g, ''), groupKey(nome).replace(/[^a-z0-9]/g, '')].filter(Boolean);
            list.push({ label, keys: keys.length ? keys : [groupKey(label).replace(/[^a-z0-9]/g, '')] });
        });
    }
    return (raw) => {
        const t = String(raw == null ? '' : raw).trim().replace(/\s+/g, ' ');
        if (!t) return 'Sem veículo';
        const n = groupKey(t).replace(/[^a-z0-9]/g, '');
        const o = list.find(x => x.keys.some(k => k && (n === k || (k.length >= 5 && n.includes(k)))));
        return o ? o.label : t;
    };
}

// Soma uma planilha (valor, litros) por veículo, respeitando o período
function aggregateSheet(sheet, range, resolve) {
    const out = { count: 0, total: 0, liters: 0, byVeh: new Map() };
    if (!sheet || !sheet.rows.length) return out;

    const h = sheet.headers;
    const iVal = colBy(h, MONEY_COLS, true);
    const iLit = colBy(h, LITERS_COLS, true);
    const iVeh = colBy(h, VIAGEM_ALIASES.veiculo, false);
    const iDate = colBy(h, DATE_COLS, true);
    const filtering = !!(range.start || range.end);

    sheet.rows.forEach(row => {
        if (filtering) {
            const d = iDate >= 0 ? looseDate(row[iDate]) : null;
            if (!inRange(d, range)) return;
        }
        const val = iVal >= 0 ? parseNumeric(row[iVal]) : null;
        const lit = iLit >= 0 ? parseNumeric(row[iLit]) : null;
        out.count++;
        if (val !== null) out.total += val;
        if (lit !== null) out.liters += lit;

        const label = resolve(iVeh >= 0 ? row[iVeh] : '');
        const key = groupKey(label);
        const cur = out.byVeh.get(key) || { label, total: 0, liters: 0, count: 0 };
        if (val !== null) cur.total += val;
        if (lit !== null) cur.liters += lit;
        cur.count++;
        out.byVeh.set(key, cur);
    });
    return out;
}

// ============================================================
// ESTATÍSTICAS — KM POR VEÍCULO (planilha Percursos)
// ============================================================
function findCol(headers, aliases) {
    for (let i = 0; i < headers.length; i++) {
        if (aliases.includes(normalizeKey(headers[i]))) return i;
    }
    return -1;
}

function computeKmStats(range) {
    const sheet = _fleet?.percursos;
    if (_fleetError) return { available: false, reason: _fleetError };
    if (!sheet || !sheet.rows.length) {
        return { available: false, reason: 'Nenhum percurso cadastrado na Frota.' };
    }

    const h = sheet.headers;
    const cols = {
        ini: findCol(h, VIAGEM_ALIASES.odometro_inicial),
        fin: findCol(h, VIAGEM_ALIASES.odometro_final),
        dist: findCol(h, VIAGEM_ALIASES.distancia_km),
        data: findCol(h, VIAGEM_ALIASES.data),
        veic: findCol(h, VIAGEM_ALIASES.veiculo)
    };

    if (cols.veic < 0) {
        return { available: false, reason: 'Não encontrei a coluna de veículo/placa nos percursos.' };
    }
    if (cols.dist < 0 && (cols.ini < 0 || cols.fin < 0)) {
        return { available: false, reason: 'Não encontrei colunas de km ou odômetro nos percursos.' };
    }

    const filtering = !!(range.start || range.end);
    const byVeh = new Map();
    const resolve = makeVehicleResolver();
    let totalKm = 0, trips = 0;

    sheet.rows.forEach(row => {
        if (filtering) {
            const d = cols.data >= 0 ? looseDate(row[cols.data]) : null;
            if (!inRange(d, range)) return;
        }

        let km = null;
        const dist = cols.dist >= 0 ? parseNumeric(row[cols.dist]) : null;
        if (dist !== null && dist >= 0) {
            km = dist;
        } else if (cols.ini >= 0 && cols.fin >= 0) {
            const a = parseNumeric(row[cols.ini]);
            const b = parseNumeric(row[cols.fin]);
            if (a !== null && b !== null && b >= a) km = b - a;
        }
        if (km === null) return;

        const veh = resolve(row[cols.veic]);
        const key = groupKey(veh);
        const cur = byVeh.get(key) || { label: veh, km: 0, trips: 0 };
        cur.km += km;
        cur.trips += 1;
        byVeh.set(key, cur);
        totalKm += km;
        trips += 1;
    });

    const vehicles = Array.from(byVeh.values())
        .sort((a, b) => b.km - a.km)
        .map(v => ({ label: truncate(v.label, 28), km: Math.round(v.km * 10) / 10, trips: v.trips }));

    return {
        available: true,
        totalKm: Math.round(totalKm * 10) / 10,
        trips,
        vehicles
    };
}

function computeFleetStats(range, km) {
    if (_fleetError || !_fleet) return { available: false, reason: _fleetError || 'Sem dados da Frota.' };

    const resolve = makeVehicleResolver();
    const abast = aggregateSheet(_fleet.abastecimentos, range, resolve);
    const serv = aggregateSheet(_fleet.servicos, range, resolve);
    const desp = aggregateSheet(_fleet.despesas, range, resolve);
    const veiculos = _fleet.veiculos.rows.length;

    // rotas mais frequentes (destino dos percursos no período)
    const sh = _fleet.percursos;
    let destinos = [];
    if (sh.rows.length) {
        const iDest = colBy(sh.headers, VIAGEM_ALIASES.destino, false);
        const iDate = colBy(sh.headers, VIAGEM_ALIASES.data, false);
        const filtering = !!(range.start || range.end);
        if (iDest >= 0) {
            const rows = sh.rows
                .filter(r => !filtering || inRange(iDate >= 0 ? looseDate(r[iDate]) : null, range))
                .map(r => ({ destino: r[iDest] }));
            destinos = topList(rows, r => r.destino, 6);
        }
    }

    const combustivel = abast.total, servicos = serv.total, despesas = desp.total;
    const custoTotal = combustivel + servicos + despesas;

    // ranking por veículo: km + litros + custos
    const rank = new Map();
    const touch = (label) => {
        const key = groupKey(label);
        if (!rank.has(key)) rank.set(key, { label, km: 0, trips: 0, liters: 0, cost: 0 });
        return rank.get(key);
    };
    if (km.available) km.vehicles.forEach(v => { const r = touch(v.label); r.km += v.km; r.trips += v.trips; });
    [abast, serv, desp].forEach((agg, idx) => {
        agg.byVeh.forEach(v => {
            const r = touch(v.label);
            r.cost += v.total;
            if (idx === 0) r.liters += v.liters;
        });
    });
    const ranking = Array.from(rank.values())
        .map(r => ({
            label: truncate(r.label, 30),
            km: Math.round(r.km * 10) / 10,
            trips: r.trips,
            liters: Math.round(r.liters * 10) / 10,
            cost: Math.round(r.cost * 100) / 100,
            costPerKm: r.km > 0 && r.cost > 0 ? r.cost / r.km : null,
            kmPerLiter: r.km > 0 && r.liters > 0 ? r.km / r.liters : null
        }))
        .filter(r => r.km > 0 || r.cost > 0)
        .sort((a, b) => (b.km - a.km) || (b.cost - a.cost))
        .slice(0, 8);

    const abastPorVeiculo = Array.from(abast.byVeh.values())
        .filter(v => v.total > 0)
        .sort((a, b) => b.total - a.total)
        .slice(0, 8)
        .map(v => ({ label: truncate(v.label, 28), total: Math.round(v.total * 100) / 100, liters: v.liters }));

    const any = veiculos > 0 || abast.count > 0 || serv.count > 0 || desp.count > 0 || (km.available && km.trips > 0);

    return {
        available: any,
        reason: any ? '' : 'Nenhum dado da Frota no período.',
        veiculos,
        abast: {
            count: abast.count, liters: abast.liters, total: abast.total,
            pricePerLiter: abast.liters > 0 && abast.total > 0 ? abast.total / abast.liters : null,
            porVeiculo: abastPorVeiculo
        },
        servicos: { count: serv.count, total: serv.total },
        despesas: { count: desp.count, total: desp.total },
        custos: { combustivel, servicos, despesas, total: custoTotal },
        destinos,
        ranking
    };
}

// ============================================================
// MODELO DE SLIDES
// ============================================================
function readTexts() {
    const val = (id, fb) => (document.getElementById(id)?.value || '').trim() || fb;
    return {
        title: val('pres-title', DEFAULT_TITLE),
        subtitle: val('pres-subtitle', DEFAULT_SUBTITLE),
        text: val('pres-text', DEFAULT_TEXT)
    };
}

function buildSlides() {
    const range = getRange();
    const stats = computeRequestStats(range);
    const km = computeKmStats(range);
    const fleet = computeFleetStats(range, km);
    const texts = readTexts();

    _ctx = {
        range, stats, km, fleet, texts,
        generatedAt: new Date(),
        author: _currentUser?.name || 'SSOT'
    };

    const noData = stats.total === 0;
    const serieLabel = stats.series.mode === 'semana' ? 'por semana' : 'por mês';

    _slides = [
        { id: 'capa', label: 'Capa', type: 'cover' },
        { id: 'texto', label: 'Apresentação (texto)', type: 'text' },
        { id: 'total', label: 'Total de solicitações', type: 'total', empty: noData },
        { id: 'periodo', label: `Solicitações ${serieLabel}`, type: 'series', empty: noData || !stats.series.values.length },
        { id: 'status', label: 'Atendidas × recusadas', type: 'status', empty: noData },
        { id: 'destinos', label: 'Principais destinos', type: 'top', key: 'destinos', empty: !stats.destinos.length },
        { id: 'setores', label: 'Principais setores', type: 'top', key: 'setores', empty: !stats.setores.length },
        { id: 'frota', label: 'Resumo da frota', type: 'frota', empty: !fleet.available },
        { id: 'km', label: 'Km por veículo', type: 'km', empty: !km.available || !km.vehicles.length },
        { id: 'rotas', label: 'Destinos dos percursos', type: 'rotas', empty: !fleet.destinos?.length },
        { id: 'abastecimento', label: 'Abastecimentos', type: 'abast', empty: !fleet.available || fleet.abast.count === 0 },
        { id: 'custos', label: 'Custos da frota', type: 'custos', empty: !fleet.available || fleet.custos.total <= 0 },
        { id: 'ranking', label: 'Ranking de veículos', type: 'ranking', empty: !fleet.available || !fleet.ranking.length },
        { id: 'fim', label: 'Encerramento', type: 'end' }
    ];
}

function isIncluded(slide) {
    return (slide.id in _selection) ? _selection[slide.id] : !slide.empty;
}

// ============================================================
// PRÉ-VISUALIZAÇÃO (HTML)
// ============================================================
function statusRows(stats) {
    return [
        { label: 'Atendidas', value: stats.atendidas, color: '#' + COLOR.green },
        { label: 'Recusadas', value: stats.recusadas, color: '#' + COLOR.red },
        { label: 'Canceladas', value: stats.canceladas, color: '#' + COLOR.gray },
        { label: 'Em análise', value: stats.pendentes, color: '#' + COLOR.amber }
    ];
}

function barsHtml(items, valueKey, unit) {
    const max = Math.max(1, ...items.map(i => i[valueKey]));
    return `<div class="pres-bars">${items.map((it, i) => `
        <div class="pres-bar-row">
            <span class="pres-bar-label">${escapeHtml(it.label)}</span>
            <span class="pres-bar-track"><span class="pres-bar-fill" style="width:${Math.max(3, (it[valueKey] / max) * 100)}%;background:#${BAR_PALETTE[i % BAR_PALETTE.length]};"></span></span>
            <span class="pres-bar-value">${unit === 'km' ? nf(it[valueKey], 1) + ' km' : unit === 'brl' ? brlCompact(it[valueKey]) : nf(it[valueKey], 0)}</span>
        </div>`).join('')}</div>`;
}

function emptyHtml(msg) {
    return `<div class="pres-empty">${escapeHtml(msg)}</div>`;
}

function previewSlideHtml(s) {
    const { stats, km, fleet, texts, range, generatedAt } = _ctx;
    const shell = (title, body) => `<div class="pres-slide"><div class="pres-head">${escapeHtml(title)}</div>${body}</div>`;
    const noData = (title, msg) => shell(title, `<div class="pres-body">${emptyHtml(msg)}</div>`);

    switch (s.type) {
        case 'cover':
            return `<div class="pres-slide pres-slide--dark">
                <div class="pres-cover-bar"></div>
                <div class="pres-cover-title">${escapeHtml(texts.title)}</div>
                <div class="pres-cover-sub">${escapeHtml(texts.subtitle)}</div>
                <div class="pres-cover-period">${escapeHtml(range.label)}</div>
            </div>`;

        case 'text':
            return `<div class="pres-slide">
                <div class="pres-head">Apresentação</div>
                <div class="pres-body pres-body--text">${escapeHtml(texts.text).replace(/\n/g, '<br>')}</div>
            </div>`;

        case 'total':
            if (s.empty) return `<div class="pres-slide"><div class="pres-head">Total de solicitações</div><div class="pres-body">${emptyHtml('Nenhuma solicitação no período.')}</div></div>`;
            return `<div class="pres-slide">
                <div class="pres-head">Total de solicitações</div>
                <div class="pres-body pres-total">
                    <div class="pres-total-main">
                        <div class="pres-total-num">${nf(stats.total)}</div>
                        <div class="pres-total-label">solicitações<br>${escapeHtml(range.label)}</div>
                    </div>
                    <div class="pres-kpis">
                        ${statusRows(stats).map(r => `<div class="pres-kpi"><b style="color:${r.color}">${nf(r.value)}</b><span>${r.label}</span></div>`).join('')}
                    </div>
                </div>
            </div>`;

        case 'series':
            if (s.empty) return `<div class="pres-slide"><div class="pres-head">${escapeHtml(s.label)}</div><div class="pres-body">${emptyHtml('Sem dados no período.')}</div></div>`;
            return `<div class="pres-slide">
                <div class="pres-head">${escapeHtml(s.label)}</div>
                <div class="pres-body">${barsHtml(stats.series.labels.map((l, i) => ({ label: l, v: stats.series.values[i] })), 'v')}</div>
            </div>`;

        case 'status': {
            if (s.empty) return `<div class="pres-slide"><div class="pres-head">Atendidas × recusadas</div><div class="pres-body">${emptyHtml('Nenhuma solicitação no período.')}</div></div>`;
            const rows = statusRows(stats);
            let acc = 0;
            const stops = rows.map(r => {
                const from = acc;
                acc += (r.value / stats.total) * 100;
                return `${r.color} ${from}% ${acc}%`;
            }).join(', ');
            return `<div class="pres-slide">
                <div class="pres-head">Atendidas × recusadas</div>
                <div class="pres-body pres-status">
                    <div class="pres-donut" style="background:conic-gradient(${stops});"><span>${pct(stats.taxa)}</span></div>
                    <ul class="pres-legend">
                        ${rows.map(r => `<li><i style="background:${r.color}"></i>${r.label}: <b>${nf(r.value)}</b></li>`).join('')}
                        <li class="pres-legend-note">Taxa de atendimento: atendidas ÷ (atendidas + recusadas)</li>
                    </ul>
                </div>
            </div>`;
        }

        case 'top': {
            const title = s.key === 'destinos' ? 'Principais destinos' : 'Principais setores solicitantes';
            if (s.empty) return `<div class="pres-slide"><div class="pres-head">${title}</div><div class="pres-body">${emptyHtml('Sem dados no período.')}</div></div>`;
            return `<div class="pres-slide"><div class="pres-head">${title}</div><div class="pres-body">${barsHtml(stats[s.key], 'value')}</div></div>`;
        }

        case 'km':
            if (s.empty) return `<div class="pres-slide"><div class="pres-head">Km por veículo</div><div class="pres-body">${emptyHtml(km.available ? 'Nenhum percurso com km no período.' : km.reason)}</div></div>`;
            return `<div class="pres-slide">
                <div class="pres-head">Km total por veículo</div>
                <div class="pres-body pres-km">
                    <div class="pres-km-side">
                        <div class="pres-total-num">${nf(km.totalKm, 1)}</div>
                        <div class="pres-total-label">km rodados<br>${nf(km.trips)} percursos</div>
                    </div>
                    <div class="pres-km-chart">${barsHtml(km.vehicles.slice(0, 8), 'km', 'km')}</div>
                </div>
            </div>`;

        case 'frota': {
            if (s.empty) return noData('Resumo da frota', fleet.reason || 'Sem dados da Frota.');
            const kmTotal = km.available ? km.totalKm : 0;
            const cards = [
                { v: nf(fleet.veiculos), l: 'Veículos cadastrados', c: COLOR.blue },
                { v: nf(km.available ? km.trips : 0), l: 'Percursos', c: COLOR.teal },
                { v: kmTotal > 0 ? nf(kmTotal, 1) : '—', l: 'Km rodados', c: COLOR.navy },
                { v: nf(fleet.abast.liters, 1), l: 'Litros abastecidos', c: COLOR.amber },
                { v: brlCompact(fleet.custos.total), l: 'Custo total', c: COLOR.red },
                { v: kmTotal > 0 && fleet.custos.total > 0 ? brl(fleet.custos.total / kmTotal) : '—', l: 'Custo por km', c: COLOR.green }
            ];
            return shell('Resumo da frota', `<div class="pres-body"><div class="pres-kpis pres-kpis--3">${cards.map(c =>
                `<div class="pres-kpi"><b style="color:#${c.c}">${escapeHtml(c.v)}</b><span>${c.l}</span></div>`).join('')}</div></div>`);
        }

        case 'rotas':
            if (s.empty) return noData('Destinos dos percursos', 'Nenhum percurso com destino no período.');
            return shell('Destinos mais frequentes', `<div class="pres-body">${barsHtml(fleet.destinos, 'value')}</div>`);

        case 'abast': {
            if (s.empty) return noData('Abastecimentos', 'Nenhum abastecimento no período.');
            const a = fleet.abast;
            return shell('Abastecimentos', `<div class="pres-body pres-km">
                <div class="pres-km-side">
                    <div class="pres-total-num">${brlCompact(a.total)}</div>
                    <div class="pres-total-label">${nf(a.liters, 1)} litros · ${nf(a.count)} abastecimentos${a.pricePerLiter ? `<br>média ${brl(a.pricePerLiter)} por litro` : ''}</div>
                </div>
                <div class="pres-km-chart">${a.porVeiculo.length ? barsHtml(a.porVeiculo.slice(0, 8), 'total', 'brl') : emptyHtml('Sem valores por veículo.')}</div>
            </div>`);
        }

        case 'custos': {
            if (s.empty) return noData('Custos da frota', 'Nenhum custo registrado no período.');
            const c = fleet.custos;
            const rows = [
                { label: 'Combustível', value: c.combustivel, color: '#' + COLOR.amber },
                { label: 'Serviços', value: c.servicos, color: '#' + COLOR.blue },
                { label: 'Despesas', value: c.despesas, color: '#' + COLOR.purple }
            ];
            let acc = 0;
            const stops = rows.map(r => {
                const from = acc;
                acc += (r.value / c.total) * 100;
                return `${r.color} ${from}% ${acc}%`;
            }).join(', ');
            return shell('Custos da frota', `<div class="pres-body pres-status">
                <div class="pres-donut" style="background:conic-gradient(${stops});"><span>${brlCompact(c.total)}</span></div>
                <ul class="pres-legend">
                    ${rows.map(r => `<li><i style="background:${r.color}"></i>${r.label}: <b>${brl(r.value)}</b></li>`).join('')}
                    <li class="pres-legend-note">Total no período: ${brl(c.total)}</li>
                </ul>
            </div>`);
        }

        case 'ranking': {
            if (s.empty) return noData('Ranking de veículos', 'Sem dados de veículos no período.');
            const rowsHtml = fleet.ranking.slice(0, 6).map(r => `<tr>
                <td>${escapeHtml(r.label)}</td><td>${nf(r.km, 1)}</td><td>${nf(r.trips)}</td><td>${nf(r.liters, 1)}</td>
                <td>${brlCompact(r.cost)}</td><td>${r.costPerKm ? brl(r.costPerKm) : '—'}</td><td>${r.kmPerLiter ? nf(r.kmPerLiter, 1) : '—'}</td></tr>`).join('');
            return shell('Ranking de veículos', `<div class="pres-body"><table class="pres-table">
                <thead><tr><th>Veículo</th><th>Km</th><th>Perc.</th><th>Litros</th><th>Custo</th><th>R$/km</th><th>Km/L</th></tr></thead>
                <tbody>${rowsHtml}</tbody></table></div>`);
        }

        case 'end':
            return `<div class="pres-slide pres-slide--dark pres-slide--center">
                <div class="pres-cover-title">Obrigado</div>
                <div class="pres-cover-sub">Gerado pelo SSOT em ${escapeHtml(formatDate(generatedAt))}</div>
            </div>`;
    }
    return '';
}

function renderPreview() {
    const box = document.getElementById('pres-preview');
    if (!box || !_ctx) return;

    box.innerHTML = _slides.map((s, i) => {
        const on = isIncluded(s);
        return `
        <div class="pres-card${on ? '' : ' is-off'}">
            <label class="pres-card-head">
                <input type="checkbox" data-pres-slide="${s.id}" ${on ? 'checked' : ''}>
                <span class="pres-card-num">${i + 1}</span>
                <span class="pres-card-label">${escapeHtml(s.label)}</span>
                ${s.empty ? '<span class="pres-card-flag">sem dados</span>' : ''}
            </label>
            <div class="pres-stage">${previewSlideHtml(s)}</div>
        </div>`;
    }).join('');

    const count = _slides.filter(isIncluded).length;
    const info = document.getElementById('pres-count');
    if (info) info.textContent = `${count} de ${_slides.length} slides incluídos`;
    const btn = document.getElementById('pres-download');
    if (btn) btn.disabled = count === 0;
}

function rebuild() {
    buildSlides();
    renderPreview();
}

// ============================================================
// EXPORTAÇÃO — POWERPOINT (PptxGenJS)
// ============================================================
function pptxHeader(pptx, slide, title) {
    slide.background = { color: COLOR.light };
    slide.addShape(pptx.shapes.RECTANGLE, { x: 0, y: 0, w: 13.333, h: 1.0, fill: { color: COLOR.navy }, line: { color: COLOR.navy } });
    slide.addShape(pptx.shapes.RECTANGLE, { x: 0, y: 1.0, w: 13.333, h: 0.06, fill: { color: COLOR.blue }, line: { color: COLOR.blue } });
    slide.addText(title, { x: 0.6, y: 0.15, w: 10.6, h: 0.7, fontFace: 'Calibri', fontSize: 28, bold: true, color: COLOR.white, valign: 'middle' });
    slide.addText('SSOT', { x: 11.4, y: 0.15, w: 1.4, h: 0.7, fontFace: 'Calibri', fontSize: 18, bold: true, color: '9CC3E6', align: 'right', valign: 'middle' });
    slide.addText(_ctx.range.label, { x: 0.6, y: 6.95, w: 8, h: 0.35, fontFace: 'Calibri', fontSize: 11, color: COLOR.muted });
    slide.slideNumber = { x: 12.3, y: 6.95, w: 0.6, h: 0.35, fontFace: 'Calibri', fontSize: 11, color: COLOR.muted, align: 'right' };
}

function pptxNoData(slide, msg) {
    slide.addText(msg, { x: 1, y: 2.8, w: 11.3, h: 1.2, fontFace: 'Calibri', fontSize: 22, color: COLOR.muted, align: 'center', valign: 'middle' });
}

function pptxBarChart(pptx, slide, labels, values, opts = {}) {
    // Em gráficos horizontais o 1º item fica embaixo; invertemos para o maior ficar no topo
    const horizontal = opts.horizontal !== false;
    const L = horizontal ? labels.slice().reverse() : labels.slice();
    const V = horizontal ? values.slice().reverse() : values.slice();
    const colors = horizontal
        ? labels.map((_, i) => BAR_PALETTE[i % BAR_PALETTE.length]).reverse()
        : labels.map((_, i) => BAR_PALETTE[i % BAR_PALETTE.length]);

    slide.addChart(pptx.charts.BAR, [{ name: opts.name || 'Total', labels: L, values: V }], {
        x: opts.x ?? 0.6, y: opts.y ?? 1.5, w: opts.w ?? 12.1, h: opts.h ?? 5.2,
        barDir: horizontal ? 'bar' : 'col',
        barGapWidthPct: 45,
        chartColors: colors,
        showLegend: false,
        showTitle: false,
        showValue: true,
        dataLabelFontSize: 14,
        dataLabelFontBold: true,
        dataLabelColor: COLOR.text,
        dataLabelFormatCode: opts.format || '#,##0',
        catAxisLabelFontSize: 14,
        catAxisLabelColor: COLOR.text,
        catAxisLabelFontFace: 'Calibri',
        valAxisHidden: true,
        valAxisLabelFontSize: 11,
        valGridLine: { style: 'none' },
        catGridLine: { style: 'none' }
    });
}

function addPptxSlide(pptx, s) {
    const { stats, km, fleet, texts, range, generatedAt } = _ctx;
    const slide = pptx.addSlide();

    switch (s.type) {
        case 'cover': {
            slide.background = { color: COLOR.navy };
            slide.addShape(pptx.shapes.RECTANGLE, { x: 0.8, y: 2.2, w: 0.14, h: 2.6, fill: { color: COLOR.blue }, line: { color: COLOR.blue } });
            slide.addText(texts.title, { x: 1.2, y: 2.1, w: 11.2, h: 1.6, fontFace: 'Calibri', fontSize: 44, bold: true, color: COLOR.white, valign: 'middle' });
            slide.addText(texts.subtitle, { x: 1.2, y: 3.7, w: 11.2, h: 0.7, fontFace: 'Calibri', fontSize: 22, color: '9CC3E6', valign: 'middle' });
            slide.addText(range.label, { x: 1.2, y: 4.4, w: 11.2, h: 0.5, fontFace: 'Calibri', fontSize: 18, color: COLOR.white, valign: 'middle' });
            slide.addText(`Gerado em ${formatDate(generatedAt)}`, { x: 1.2, y: 6.7, w: 6, h: 0.4, fontFace: 'Calibri', fontSize: 12, color: '9CC3E6' });
            break;
        }

        case 'text': {
            pptxHeader(pptx, slide, 'Apresentação');
            slide.addShape(pptx.shapes.RECTANGLE, { x: 0.7, y: 1.7, w: 0.1, h: 4.6, fill: { color: COLOR.blue }, line: { color: COLOR.blue } });
            slide.addText(texts.text, { x: 1.1, y: 1.6, w: 11.4, h: 4.9, fontFace: 'Calibri', fontSize: 24, color: COLOR.text, valign: 'top', paraSpaceAfter: 10, fit: 'shrink' });
            break;
        }

        case 'total': {
            pptxHeader(pptx, slide, 'Total de solicitações');
            if (s.empty) { pptxNoData(slide, 'Nenhuma solicitação no período.'); break; }
            slide.addText(nf(stats.total), { x: 0.6, y: 1.9, w: 5.4, h: 2.2, fontFace: 'Calibri', fontSize: 110, bold: true, color: COLOR.navy, align: 'center', valign: 'middle' });
            slide.addText(`solicitações\n${range.label}`, { x: 0.6, y: 4.1, w: 5.4, h: 1.0, fontFace: 'Calibri', fontSize: 20, color: COLOR.muted, align: 'center', valign: 'top' });

            const cards = statusRows(stats);
            cards.forEach((c, i) => {
                const col = i % 2, row = Math.floor(i / 2);
                const x = 6.6 + col * 3.15, y = 1.7 + row * 2.3;
                slide.addShape(pptx.shapes.ROUNDED_RECTANGLE, { x, y, w: 2.95, h: 2.05, rectRadius: 0.12, fill: { color: COLOR.white }, line: { color: COLOR.line, width: 1 } });
                slide.addShape(pptx.shapes.RECTANGLE, { x, y: y + 0.25, w: 0.08, h: 1.55, fill: { color: c.color.replace('#', '') }, line: { color: c.color.replace('#', '') } });
                slide.addText(nf(c.value), { x: x + 0.2, y: y + 0.2, w: 2.6, h: 1.0, fontFace: 'Calibri', fontSize: 44, bold: true, color: c.color.replace('#', ''), valign: 'middle' });
                slide.addText(c.label, { x: x + 0.2, y: y + 1.2, w: 2.6, h: 0.6, fontFace: 'Calibri', fontSize: 16, color: COLOR.text, valign: 'middle' });
            });
            break;
        }

        case 'series': {
            pptxHeader(pptx, slide, s.label.charAt(0).toUpperCase() + s.label.slice(1));
            if (s.empty) { pptxNoData(slide, 'Sem dados no período.'); break; }
            pptxBarChart(pptx, slide, stats.series.labels, stats.series.values, { horizontal: false, name: 'Solicitações' });
            break;
        }

        case 'status': {
            pptxHeader(pptx, slide, 'Atendidas × recusadas');
            if (s.empty) { pptxNoData(slide, 'Nenhuma solicitação no período.'); break; }
            const rows = statusRows(stats).filter(r => r.value > 0);
            slide.addChart(pptx.charts.DOUGHNUT, [{
                name: 'Status',
                labels: rows.map(r => r.label),
                values: rows.map(r => r.value)
            }], {
                x: 0.6, y: 1.4, w: 6.2, h: 5.3,
                holeSize: 58,
                chartColors: rows.map(r => r.color.replace('#', '')),
                showLegend: false,
                showTitle: false,
                showPercent: true,
                showValue: false,
                showLabel: false,
                dataLabelColor: COLOR.white,
                dataLabelFontSize: 16,
                dataLabelFontBold: true
            });

            statusRows(stats).forEach((r, i) => {
                const y = 1.9 + i * 0.95;
                const c = r.color.replace('#', '');
                slide.addShape(pptx.shapes.RECTANGLE, { x: 7.4, y: y + 0.12, w: 0.35, h: 0.35, fill: { color: c }, line: { color: c } });
                slide.addText(r.label, { x: 7.9, y, w: 3.0, h: 0.6, fontFace: 'Calibri', fontSize: 20, color: COLOR.text, valign: 'middle' });
                slide.addText(nf(r.value), { x: 10.9, y, w: 1.8, h: 0.6, fontFace: 'Calibri', fontSize: 24, bold: true, color: c, align: 'right', valign: 'middle' });
            });
            slide.addText(`Taxa de atendimento: ${pct(stats.taxa)}`, { x: 7.4, y: 5.75, w: 5.3, h: 0.5, fontFace: 'Calibri', fontSize: 18, bold: true, color: COLOR.navy });
            slide.addText('Atendidas ÷ (atendidas + recusadas)', { x: 7.4, y: 6.2, w: 5.3, h: 0.4, fontFace: 'Calibri', fontSize: 12, color: COLOR.muted });
            break;
        }

        case 'top': {
            const title = s.key === 'destinos' ? 'Principais destinos' : 'Principais setores solicitantes';
            pptxHeader(pptx, slide, title);
            if (s.empty) { pptxNoData(slide, 'Sem dados no período.'); break; }
            const list = stats[s.key];
            pptxBarChart(pptx, slide, list.map(i => i.label), list.map(i => i.value), { name: 'Solicitações' });
            break;
        }

        case 'km': {
            pptxHeader(pptx, slide, 'Km total por veículo');
            if (s.empty) { pptxNoData(slide, km.available ? 'Nenhum percurso com km no período.' : km.reason); break; }
            slide.addText(nf(km.totalKm, 1), { x: 0.5, y: 1.9, w: 4.4, h: 1.8, fontFace: 'Calibri', fontSize: 66, bold: true, color: COLOR.navy, align: 'center', valign: 'middle', fit: 'shrink' });
            slide.addText(`km rodados\n${nf(km.trips)} percursos · ${nf(km.vehicles.length)} veículos`, { x: 0.5, y: 3.7, w: 4.4, h: 1.1, fontFace: 'Calibri', fontSize: 18, color: COLOR.muted, align: 'center', valign: 'top' });
            const top = km.vehicles.slice(0, 10);
            pptxBarChart(pptx, slide, top.map(v => v.label), top.map(v => v.km), { x: 5.1, y: 1.4, w: 7.7, h: 5.4, name: 'Km', format: '#,##0.0' });
            if (km.vehicles.length > 10) {
                slide.addText(`+ ${km.vehicles.length - 10} veículos não exibidos`, { x: 5.1, y: 6.6, w: 7.7, h: 0.3, fontFace: 'Calibri', fontSize: 11, color: COLOR.muted, align: 'right' });
            }
            break;
        }

        case 'frota': {
            pptxHeader(pptx, slide, 'Resumo da frota');
            if (s.empty) { pptxNoData(slide, fleet.reason || 'Sem dados da Frota.'); break; }
            const kmTotal = km.available ? km.totalKm : 0;
            const cards = [
                { v: nf(fleet.veiculos), l: 'Veículos cadastrados', c: COLOR.blue },
                { v: nf(km.available ? km.trips : 0), l: 'Percursos', c: COLOR.teal },
                { v: kmTotal > 0 ? nf(kmTotal, 1) : '—', l: 'Km rodados', c: COLOR.navy },
                { v: nf(fleet.abast.liters, 1), l: 'Litros abastecidos', c: COLOR.amber },
                { v: brlCompact(fleet.custos.total), l: 'Custo total', c: COLOR.red },
                { v: kmTotal > 0 && fleet.custos.total > 0 ? brl(fleet.custos.total / kmTotal) : '—', l: 'Custo por km', c: COLOR.green }
            ];
            cards.forEach((c, i) => {
                const col = i % 3, row = Math.floor(i / 3);
                const x = 0.7 + col * 4.1, y = 1.7 + row * 2.6;
                slide.addShape(pptx.shapes.ROUNDED_RECTANGLE, { x, y, w: 3.85, h: 2.3, rectRadius: 0.12, fill: { color: COLOR.white }, line: { color: COLOR.line, width: 1 } });
                slide.addShape(pptx.shapes.RECTANGLE, { x, y: y + 0.3, w: 0.08, h: 1.7, fill: { color: c.c }, line: { color: c.c } });
                slide.addText(c.v, { x: x + 0.25, y: y + 0.25, w: 3.45, h: 1.2, fontFace: 'Calibri', fontSize: 38, bold: true, color: c.c, valign: 'middle', fit: 'shrink' });
                slide.addText(c.l, { x: x + 0.25, y: y + 1.45, w: 3.45, h: 0.6, fontFace: 'Calibri', fontSize: 16, color: COLOR.text, valign: 'middle' });
            });
            break;
        }

        case 'rotas': {
            pptxHeader(pptx, slide, 'Destinos mais frequentes');
            if (s.empty) { pptxNoData(slide, 'Nenhum percurso com destino no período.'); break; }
            pptxBarChart(pptx, slide, fleet.destinos.map(d => d.label), fleet.destinos.map(d => d.value), { name: 'Percursos' });
            break;
        }

        case 'abast': {
            pptxHeader(pptx, slide, 'Abastecimentos');
            if (s.empty) { pptxNoData(slide, 'Nenhum abastecimento no período.'); break; }
            const a = fleet.abast;
            slide.addText(brlCompact(a.total), { x: 0.5, y: 1.9, w: 4.4, h: 1.6, fontFace: 'Calibri', fontSize: 54, bold: true, color: COLOR.navy, align: 'center', valign: 'middle', fit: 'shrink' });
            slide.addText(`${nf(a.liters, 1)} litros · ${nf(a.count)} abastecimentos` + (a.pricePerLiter ? `\nmédia ${brl(a.pricePerLiter)} por litro` : ''),
                { x: 0.5, y: 3.5, w: 4.4, h: 1.3, fontFace: 'Calibri', fontSize: 16, color: COLOR.muted, align: 'center', valign: 'top' });
            if (a.porVeiculo.length) {
                pptxBarChart(pptx, slide, a.porVeiculo.map(v => v.label), a.porVeiculo.map(v => v.total),
                    { x: 5.1, y: 1.4, w: 7.7, h: 5.4, name: 'Gasto (R$)', format: '"R$" #,##0' });
            }
            break;
        }

        case 'custos': {
            pptxHeader(pptx, slide, 'Custos da frota');
            if (s.empty) { pptxNoData(slide, 'Nenhum custo registrado no período.'); break; }
            const c = fleet.custos;
            const rows = [
                { label: 'Combustível', value: c.combustivel, color: COLOR.amber },
                { label: 'Serviços', value: c.servicos, color: COLOR.blue },
                { label: 'Despesas', value: c.despesas, color: COLOR.purple }
            ];
            const shown = rows.filter(r => r.value > 0);
            slide.addChart(pptx.charts.DOUGHNUT, [{ name: 'Custos', labels: shown.map(r => r.label), values: shown.map(r => Math.round(r.value * 100) / 100) }], {
                x: 0.6, y: 1.4, w: 6.2, h: 5.3, holeSize: 58,
                chartColors: shown.map(r => r.color),
                showLegend: false, showTitle: false, showPercent: true, showValue: false, showLabel: false,
                dataLabelColor: COLOR.white, dataLabelFontSize: 16, dataLabelFontBold: true
            });
            rows.forEach((r, i) => {
                const y = 1.9 + i * 0.95;
                slide.addShape(pptx.shapes.RECTANGLE, { x: 7.4, y: y + 0.12, w: 0.35, h: 0.35, fill: { color: r.color }, line: { color: r.color } });
                slide.addText(r.label, { x: 7.9, y, w: 2.6, h: 0.6, fontFace: 'Calibri', fontSize: 20, color: COLOR.text, valign: 'middle' });
                slide.addText(brl(r.value), { x: 10.3, y, w: 2.5, h: 0.6, fontFace: 'Calibri', fontSize: 20, bold: true, color: r.color, align: 'right', valign: 'middle' });
            });
            slide.addText(`Total: ${brl(c.total)}`, { x: 7.4, y: 5.4, w: 5.4, h: 0.6, fontFace: 'Calibri', fontSize: 22, bold: true, color: COLOR.navy });
            break;
        }

        case 'ranking': {
            pptxHeader(pptx, slide, 'Ranking de veículos');
            if (s.empty) { pptxNoData(slide, 'Sem dados de veículos no período.'); break; }
            const head = ['Veículo', 'Km', 'Percursos', 'Litros', 'Custo', 'R$/km', 'Km/L'].map((t, i) => ({
                text: t,
                options: { bold: true, color: COLOR.white, fill: { color: COLOR.navy }, align: i === 0 ? 'left' : 'right' }
            }));
            const body = fleet.ranking.map((r, idx) => {
                const fill = { color: idx % 2 ? 'EEF2F6' : COLOR.white };
                const cell = (text, i) => ({ text, options: { fill, color: COLOR.text, align: i === 0 ? 'left' : 'right' } });
                return [
                    r.label, nf(r.km, 1), nf(r.trips), nf(r.liters, 1), brl(r.cost),
                    r.costPerKm ? brl(r.costPerKm) : '—', r.kmPerLiter ? nf(r.kmPerLiter, 1) : '—'
                ].map(cell);
            });
            slide.addTable([head, ...body], {
                x: 0.6, y: 1.5, w: 12.1, colW: [3.7, 1.4, 1.4, 1.3, 1.8, 1.4, 1.1],
                rowH: 0.5, fontFace: 'Calibri', fontSize: 14, valign: 'middle',
                border: { type: 'solid', pt: 0.75, color: COLOR.line }
            });
            slide.addText('R$/km = custo total (combustível + serviços + despesas) ÷ km rodados · Km/L = km ÷ litros abastecidos',
                { x: 0.6, y: 6.55, w: 12.1, h: 0.35, fontFace: 'Calibri', fontSize: 11, color: COLOR.muted });
            break;
        }

        case 'end': {
            slide.background = { color: COLOR.navy };
            slide.addText('Obrigado', { x: 0.8, y: 2.6, w: 11.7, h: 1.4, fontFace: 'Calibri', fontSize: 54, bold: true, color: COLOR.white, align: 'center', valign: 'middle' });
            slide.addText(`Gerado pelo SSOT em ${formatDate(generatedAt)}`, { x: 0.8, y: 4.0, w: 11.7, h: 0.6, fontFace: 'Calibri', fontSize: 18, color: '9CC3E6', align: 'center' });
            break;
        }
    }
}

async function exportPptx() {
    if (typeof window.PptxGenJS === 'undefined') {
        await sstAlert('A biblioteca de apresentações não foi carregada. Recarregue a página com Ctrl+F5 e tente de novo.', 'Biblioteca indisponível', 'warning');
        return;
    }

    rebuild();
    const chosen = _slides.filter(isIncluded);
    if (!chosen.length) {
        showNotification('Apresentação', 'Marque pelo menos um slide.', 'warning');
        return;
    }

    const btn = document.getElementById('pres-download');
    const original = btn?.innerHTML;
    if (btn) { btn.disabled = true; btn.textContent = 'Gerando...'; }

    try {
        const pptx = new window.PptxGenJS();
        pptx.layout = 'LAYOUT_WIDE';
        pptx.author = _ctx.author;
        pptx.company = 'SSOT';
        pptx.title = _ctx.texts.title;
        pptx.subject = `Período: ${_ctx.range.label}`;

        chosen.forEach(s => addPptxSlide(pptx, s));

        const stamp = new Date().toISOString().slice(0, 10);
        await pptx.writeFile({ fileName: `SSOT-Apresentacao-${stamp}.pptx` });

        try {
            await addHistory('Apresentação Gerada', '-', `${chosen.length} slide(s) · ${_ctx.range.label} · Por: ${_currentUser?.name || 'Sistema'}`);
        } catch (e) { /* histórico é opcional */ }

        showNotification('Apresentação', 'Arquivo PowerPoint gerado!', 'success');
    } catch (err) {
        console.error('[Apresentacao] export:', err);
        await sstAlert('Não foi possível gerar a apresentação.\n\n' + (err?.message || ''), 'Erro', 'danger');
    } finally {
        if (btn) { btn.innerHTML = original; }
        renderPreview();
    }
}

// ============================================================
// DADOS DA FROTA
// ============================================================
async function loadFleet(force = false) {
    if (!_db) { _fleetError = 'Banco de dados não conectado.'; return; }
    if (!force && _fleet && Date.now() - _fleetLoadedAt < 60000) return;

    try {
        const snap = await get(ref(_db, 'fleet'));
        const val = snap.val() || {};
        const read = (key) => {
            const sheet = val[key] || {};
            return { headers: toArray(sheet.headers), rows: toArray(sheet.rows).map(r => toArray(r)) };
        };
        _fleet = {
            percursos: read('percursos'),
            abastecimentos: read('abastecimentos'),
            servicos: read('servicos'),
            despesas: read('despesas'),
            veiculos: read('veiculos')
        };
        _fleetError = '';
        _fleetLoadedAt = Date.now();
    } catch (err) {
        console.error('[Apresentacao] fleet:', err);
        _fleet = null;
        _fleetError = 'Não foi possível ler os percursos da Frota.';
    }
}

// ============================================================
// INTERFACE
// ============================================================
function setPeriod(period) {
    _period = period;
    document.querySelectorAll('#pres-period-tabs .tab-inner').forEach(t => {
        t.classList.toggle('active', t.dataset.period === period);
    });
    const custom = document.getElementById('pres-custom-range');
    if (custom) custom.style.display = period === 'custom' ? 'flex' : 'none';
    rebuild();
}

function bindUI() {
    if (_bound) return;
    const tab = document.getElementById('admin-apresentacao-tab');
    if (!tab) return;
    _bound = true;

    tab.querySelectorAll('#pres-period-tabs .tab-inner').forEach(btn => {
        btn.addEventListener('click', () => setPeriod(btn.dataset.period));
    });

    ['pres-start', 'pres-end'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', rebuild);
    });

    const onText = debounce(rebuild, 300);
    ['pres-title', 'pres-subtitle', 'pres-text'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', onText);
    });

    document.getElementById('pres-refresh')?.addEventListener('click', async () => {
        await loadFleet(true);
        rebuild();
        showNotification('Apresentação', 'Dados atualizados.', 'success', 1800);
    });

    document.getElementById('pres-download')?.addEventListener('click', exportPptx);

    document.getElementById('pres-preview')?.addEventListener('change', (e) => {
        const cb = e.target.closest('[data-pres-slide]');
        if (!cb) return;
        _selection[cb.getAttribute('data-pres-slide')] = cb.checked;
        renderPreview();
    });

    const ph = (id, v) => { const el = document.getElementById(id); if (el && !el.value) el.placeholder = v; };
    ph('pres-title', DEFAULT_TITLE);
    ph('pres-subtitle', DEFAULT_SUBTITLE);
    ph('pres-text', DEFAULT_TEXT);
}

export async function initApresentacao() {
    bindUI();
    const box = document.getElementById('pres-preview');
    if (box && !_ctx) box.innerHTML = '<div class="pres-loading">Carregando dados…</div>';

    await loadFleet();
    rebuild();
}

export function getApresentacaoInfo() {
    return { version: APP_VERSION, slides: _slides.map(s => ({ id: s.id, included: isIncluded(s) })) };
}

// Exposto para testes e para uso por outras telas
export const __internals = {
    looseDate, parseNumeric, computeKmStats, computeRequestStats, buildTimeSeries, topList
};