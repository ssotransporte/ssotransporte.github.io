// ============================================================
// SSOT - APRESENTAÇÃO (v2.0 · modelo HSF)
// Gera uma apresentação de slides (.pptx) com os números do SSOT,
// montada em cima do arquivo MODELO_HSF.pptx:
//   slides 1 a 3 (modelo) · DADOS A PARTIR DO SLIDE 4 · "Obrigado" (modelo)
//
// Slides de dados: texto · total de solicitações · solicitações por mês/semana ·
// atendidas × recusadas · destinos · setores · RESUMO DA FROTA · km por veículo ·
// rotas · abastecimentos · custos · ranking de veículos
//
// - Dados de solicitações: Requests.getRequests() (tempo real)
// - Dados da Frota: nó "fleet" do Firebase (Percursos, Abastecimentos,
//   Serviços, Despesas e Veículos)
// - Pré-visualização em HTML de TODOS os slides (clique para ampliar e navegar)
//   + exportação com PptxGenJS (gráficos editáveis)
//   encaixada no modelo pelo apresentacao-modelo.js
// ============================================================

import {
    ref, get
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

import { showNotification, escapeHtml, parseDateSafe, formatDate, debounce } from './utils.js';
import { sstAlert } from './dialogs.js';
import { addHistory } from './history.js';
import { getRequests } from './requests.js';
import { APP_VERSION } from './config.js';
import { buildFromTemplate, fetchTemplate, loadJSZip } from './apresentacao-modelo.js';

// ============================================================
// CONSTANTES
// ============================================================
const ATENDIDAS = ['aprovada', 'em-andamento', 'concluida'];
const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

// Cores combinando com o modelo HSF (marrom, vermelho da barra, creme)
const COLOR = {
    navy: '3C1810', blue: '2F6FB5', green: '2E9E5B', red: 'C0504D',
    amber: 'E8A317', gray: '95A5A6', teal: '1F9E94', purple: '8E5BA6',
    text: '3C1810', muted: '8A7466', light: 'FFF8E8', white: 'FFFFFF', line: 'E6D8C3'
};
const BAR_PALETTE = [COLOR.red, COLOR.amber, COLOR.green, COLOR.blue, COLOR.purple, COLOR.navy, COLOR.teal, COLOR.gray];

// Imagens de prévia dos slides do modelo (ficam na pasta img, ao lado do index.html)
const PREVIEW_DIR = 'img/';
let _firstDataId = null;

const DEFAULT_TITLE = 'Transporte HSF';
const DEFAULT_SUBTITLE = 'Sistema de Solicitações e Operações de Transporte';
const DEFAULT_TEXT =
    'O SSOT reúne em um só lugar o pedido, a aprovação e o acompanhamento das viagens, ' +
    'além do controle da frota. Esta apresentação resume os números do período selecionado: ' +
    'volume de solicitações, quantas foram atendidas ou recusadas e quanto cada veículo rodou.';

// Colunas das planilhas da Frota (mesmos apelidos do Relatório da área Operações)
const COLS = {
    date: ['data', 'data_hora', 'date', 'dia', 'data_abastecimento', 'data_servico', 'data_viagem', 'data_saida', 'data_de_saida', 'data_do_percurso', 'data_partida', 'dt'],
    money: ['valor_total', 'valor', 'total', 'custo', 'preco'],
    liters: ['litros', 'litro', 'qtd_litros', 'quantidade_litros'],
    vehicle: ['veiculo', 'placa', 'viatura', 'carro', 'veiculo_placa', 'frota'],
    kmIni: ['odometro_inicial', 'km_inicial', 'km_saida', 'odometro_saida', 'km_ini', 'odometro_de_saida', 'km_inicio', 'odometro_ini', 'hodometro_inicial'],
    kmFin: ['odometro_final', 'km_final', 'km_chegada', 'km_retorno', 'odometro_chegada', 'km_fim', 'km_termino', 'odometro_fim', 'km_fin', 'hodometro_final'],
    kmDist: ['distancia', 'distancia_km', 'km_percorridos', 'km', 'kms', 'distancia_percorrida', 'km_percorrido', 'km_rodados', 'km_rodado'],
    destino: ['destino', 'destino_viagem', 'para', 'chegada', 'local_chegada', 'local_destino', 'ponto_de_chegada']
};
const VEH_NAME_COLS = ['nome', 'apelido', 'modelo', 'veiculo', 'descricao', 'marca_modelo', 'modelo_veiculo'];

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

    // número do Excel guardado como texto (ex.: "46000" ou "46000,5")
    if (/^\d{5}([.,]\d+)?$/.test(s)) {
        const n = parseFloat(s.replace(',', '.'));
        if (n > 20000 && n < 80000) return looseDate(n);
    }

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

// Firebase devolve listas com "buracos" como objeto {0:..,2:..}: preenche os vazios
// para que cada valor continue na sua coluna
function toArray(v) {
    if (!v) return [];
    if (Array.isArray(v)) return Array.from(v, x => (x == null ? '' : x));
    if (typeof v === 'object') {
        const keys = Object.keys(v).filter(k => /^\d+$/.test(k)).map(k => parseInt(k, 10));
        if (!keys.length) return [];
        const out = new Array(Math.max(...keys) + 1).fill('');
        keys.forEach(k => { out[k] = v[k] == null ? '' : v[k]; });
        return out;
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
// ESTATÍSTICAS — DADOS DA FROTA (área Operações)
// Usa os MESMOS dados e a MESMA leitura de colunas do Relatório da área
// Operações: se ela já carregou a Frota, aproveita; senão lê do banco.
// ============================================================
const compact = (t) => groupKey(t).replace(/[^a-z0-9]/g, '');

// Procura a coluna: nome exato (na ordem dada) e, se não achar, "contém"
function colBy(headers, names, loose = true) {
    const keys = (headers || []).map(normalizeKey);
    for (const n of names) { const i = keys.indexOf(n); if (i >= 0) return i; }
    if (loose) for (const n of names) { const i = keys.findIndex(k => k.includes(n)); if (i >= 0) return i; }
    return -1;
}

// Coluna de km rodados: nunca confunde com odômetro inicial/final
function findDistCol(headers) {
    const keys = (headers || []).map(normalizeKey);
    for (const n of COLS.kmDist) { const i = keys.indexOf(n); if (i >= 0) return i; }
    for (const n of ['distancia', 'km_percorrido', 'km_rodado']) {
        const i = keys.findIndex(k => k.includes(n));
        if (i >= 0) return i;
    }
    return keys.findIndex(k => /^km(_|$)/.test(k) && !/(ini|fin|odo|saida|chegada|retorno|fim|inicio|termino)/.test(k));
}

// Dados da Frota: os que a área Operações já carregou (tempo real) ou a leitura própria
function getFleetSheets() {
    const w = (typeof window !== 'undefined') ? window._fleetDataForCharts : null;
    const live = w && ['percursos', 'abastecimentos', 'servicos', 'despesas', 'veiculos']
        .some(k => w[k] && Array.isArray(w[k].rows) && w[k].rows.length);
    return live ? w : _fleet;
}

function fleetVehicleOptions() {
    try {
        return (typeof window.getFleetVehicleOptions === 'function' ? window.getFleetVehicleOptions() : []) || [];
    } catch (e) { return []; }
}

// Mesmo nome de veículo (só o nome cadastrado, sem placa) em todos os slides.
// Usa o mesmo reconhecimento da área Operações (placa, nome, palavras do nome); se ela não
// estiver carregada, usa a lista do cadastro. Também conta os registros sem veículo ou com
// veículo que não está no cadastro (aviso nos slides).
function makeVehicleResolver(sheets) {
    const stats = { empty: 0, unmatched: new Map() };
    const options = fleetVehicleOptions();
    const matcher = (options.length && typeof window.matchFleetVehicle === 'function') ? window.matchFleetVehicle : null;

    const clean = (raw) => String(raw == null ? '' : raw).trim().replace(/\s+/g, ' ');
    let resolver;

    if (matcher) {
        resolver = (raw) => {
            const t = clean(raw);
            if (!t) { stats.empty++; return 'Sem veículo'; }
            let o = null;
            try { o = matcher(raw); } catch (e) { o = null; }
            if (o) return o.label;
            stats.unmatched.set(t, (stats.unmatched.get(t) || 0) + 1);
            return t;
        };
    } else {
        const list = [];
        const sh = sheets?.veiculos;
        if (sh && sh.rows && sh.rows.length) {
            const h = sh.headers || [];
            const iPlaca = colBy(h, ['placa'], false);
            const iNome = colBy(h, VEH_NAME_COLS, false);
            sh.rows.forEach(r => {
                const placa = iPlaca >= 0 ? String(r[iPlaca] ?? '').trim() : '';
                const nome = iNome >= 0 ? String(r[iNome] ?? '').trim() : '';
                const label = nome || placa;
                if (!label) return;
                list.push({ label, keys: [compact(placa), compact(nome)].filter(Boolean) });
            });
        }
        const match = (keys, n) => keys.some(k => k && (n === k || (k.length >= 5 && n.includes(k))));
        resolver = (raw) => {
            const t = clean(raw);
            if (!t) { stats.empty++; return 'Sem veículo'; }
            const n = compact(t);
            const o = list.find(x => match(x.keys, n));
            if (o) return o.label;
            if (list.length) stats.unmatched.set(t, (stats.unmatched.get(t) || 0) + 1);
            return t;
        };
    }

    resolver.stats = stats;
    return resolver;
}

// Percorre uma planilha respeitando o período e anota o que existe (para explicar
// ao usuário por que um slide ficou vazio)
function scanSheet(sheet, range, resolve, cb) {
    const info = { total: 0, inRange: 0, min: null, max: null, noDateCol: false, c: null, headers: [] };
    if (!sheet || !Array.isArray(sheet.rows) || !sheet.rows.length) return info;

    const h = sheet.headers || [];
    info.headers = h;
    const c = {
        date: colBy(h, COLS.date),
        veh: colBy(h, COLS.vehicle, false),
        money: colBy(h, COLS.money),
        liters: colBy(h, COLS.liters),
        kmIni: colBy(h, COLS.kmIni),
        kmFin: colBy(h, COLS.kmFin),
        kmDist: findDistCol(h),
        dest: colBy(h, COLS.destino, false)
    };
    info.c = c;
    info.noDateCol = c.date < 0;
    const filtering = !!(range.start || range.end);

    sheet.rows.forEach(row => {
        if (!Array.isArray(row) || row.every(v => v === '' || v == null)) return;   // linha vazia
        info.total++;

        const d = c.date >= 0 ? looseDate(row[c.date]) : null;
        if (d) {
            if (!info.min || d < info.min) info.min = d;
            if (!info.max || d > info.max) info.max = d;
        }
        // sem coluna de data não dá para filtrar: considera todas as linhas
        if (filtering && c.date >= 0 && !inRange(d, range)) return;

        info.inRange++;
        cb({ row, c, d, res: resolve(c.veh >= 0 ? row[c.veh] : '') });
    });
    return info;
}

// Soma uma planilha (valor, litros) por veículo
function sumSheet(sheet, range, resolve) {
    const out = { count: 0, total: 0, liters: 0, byVeh: new Map(), info: null };
    out.info = scanSheet(sheet, range, resolve, ({ row, c, res }) => {
        const val = c.money >= 0 ? parseNumeric(row[c.money]) : null;
        const lit = c.liters >= 0 ? parseNumeric(row[c.liters]) : null;
        out.count++;
        if (val !== null) out.total += val;
        if (lit !== null) out.liters += lit;

        const key = groupKey(res);
        const cur = out.byVeh.get(key) || { label: res, total: 0, liters: 0, count: 0 };
        if (val !== null) cur.total += val;
        if (lit !== null) cur.liters += lit;
        cur.count++;
        out.byVeh.set(key, cur);
    });
    return out;
}

const fmtMonthYear = (d) => d.toLocaleDateString('pt-BR', { month: '2-digit', year: 'numeric' });

// Explica quando há registros na Operações, mas nenhum no período escolhido
function outOfRangeText(range, noun, infos) {
    const total = infos.reduce((a, i) => a + i.total, 0);
    const mins = infos.map(i => i.min).filter(Boolean).map(d => d.getTime());
    const maxs = infos.map(i => i.max).filter(Boolean).map(d => d.getTime());
    let t = `Há ${nf(total)} ${noun} na área Operações, mas nenhum em ${range.label}.`;
    if (mins.length && maxs.length) {
        const a = fmtMonthYear(new Date(Math.min(...mins)));
        const b = fmtMonthYear(new Date(Math.max(...maxs)));
        t += (a === b ? ` Os registros são de ${a}.` : ` Os registros vão de ${a} a ${b}.`) + ' Escolha outro período acima.';
    } else {
        t += ' Não consegui ler as datas desses registros; use "Todo o período".';
    }
    return t;
}

function headersText(h) {
    const list = (h || []).map(x => String(x || '').trim()).filter(Boolean);
    return list.length ? ` Colunas encontradas: ${truncate(list.join(', '), 120)}.` : '';
}

// Aviso curto para os slides: registros que não puderam ser ligados a um veículo
function qualityNote(fleet) {
    const q = fleet && fleet.quality;
    if (!q) return '';
    const unknown = q.naoIdentificados.reduce((a, x) => a + x.qtd, 0);
    const parts = [];
    if (q.semVeiculo > 0) parts.push(`${nf(q.semVeiculo)} sem veículo informado`);
    if (unknown > 0) {
        const nomes = q.naoIdentificados.slice(0, 3).map(x => x.nome).join(', ');
        parts.push(`${nf(unknown)} com veículo fora do cadastro (${truncate(nomes, 50)})`);
    }
    return parts.length ? `Atenção: ${parts.join(' · ')}.` : '';
}

function collectFleet(range) {
    const sheets = getFleetSheets();

    if (!sheets) {
        const reason = _fleetError || 'Ainda não carreguei os dados da área Operações. Clique em Atualizar.';
        return {
            km: { available: false, reason, vehicles: [] },
            fleet: { available: false, reason, reasons: {}, veiculos: 0 }
        };
    }

    const resolve = makeVehicleResolver(sheets);

    // ---------- Percursos: km por veículo e destinos ----------
    const byVehKm = new Map();
    const destRaw = [];
    let totalKm = 0, trips = 0;

    const tripInfo = scanSheet(sheets.percursos, range, resolve, ({ row, c, res }) => {
        if (c.dest >= 0) destRaw.push(row[c.dest]);

        let km = null;
        const dist = c.kmDist >= 0 ? parseNumeric(row[c.kmDist]) : null;
        if (dist !== null && dist >= 0) {
            km = dist;
        } else if (c.kmIni >= 0 && c.kmFin >= 0) {
            const a = parseNumeric(row[c.kmIni]);
            const b = parseNumeric(row[c.kmFin]);
            if (a !== null && b !== null && b >= a) km = b - a;
        }
        if (km === null) return;

        const key = groupKey(res);
        const cur = byVehKm.get(key) || { label: res, km: 0, trips: 0 };
        cur.km += km;
        cur.trips += 1;
        byVehKm.set(key, cur);
        totalKm += km;
        trips += 1;
    });

    let km;
    if (!tripInfo.total) {
        km = { available: false, reason: 'Nenhum percurso cadastrado na área Operações.', vehicles: [] };
    } else if (!tripInfo.inRange) {
        km = { available: false, reason: outOfRangeText(range, 'percursos', [tripInfo]), vehicles: [] };
    } else if (tripInfo.c.kmDist < 0 && (tripInfo.c.kmIni < 0 || tripInfo.c.kmFin < 0)) {
        km = { available: false, reason: 'Não encontrei a coluna de km ou de odômetro nos percursos.' + headersText(tripInfo.headers), vehicles: [] };
    } else if (!trips) {
        km = { available: false, reason: `Os percursos de ${range.label} não têm km nem odômetro preenchidos.`, vehicles: [] };
    } else {
        const vehicles = Array.from(byVehKm.values())
            .sort((a, b) => b.km - a.km)
            .map(v => ({ label: truncate(v.label, 28), km: Math.round(v.km * 10) / 10, trips: v.trips }));
        km = { available: true, totalKm: Math.round(totalKm * 10) / 10, trips, vehicles };
    }

    // ---------- Abastecimentos, serviços e despesas ----------
    const abast = sumSheet(sheets.abastecimentos, range, resolve);
    const serv = sumSheet(sheets.servicos, range, resolve);
    const desp = sumSheet(sheets.despesas, range, resolve);
    const veiculos = (sheets.veiculos && sheets.veiculos.rows) ? sheets.veiculos.rows.length : 0;

    const destinos = topList(destRaw.map(d => ({ destino: d })), r => r.destino, 6);

    const combustivel = abast.total, servicos = serv.total, despesas = desp.total;
    const custoTotal = combustivel + servicos + despesas;

    // ---------- Ranking por veículo ----------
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

    // ---------- Motivos (mostrados no slide quando não há dados) ----------
    const costInfos = [abast.info, serv.info, desp.info];
    const costTotalRows = costInfos.reduce((a, i) => a + i.total, 0);
    const costInRange = costInfos.reduce((a, i) => a + i.inRange, 0);

    const reasons = {
        abast: !abast.info.total
            ? 'Nenhum abastecimento cadastrado na área Operações.'
            : !abast.info.inRange ? outOfRangeText(range, 'abastecimentos', [abast.info]) : '',
        custos: !costTotalRows
            ? 'Nenhum abastecimento, serviço ou despesa cadastrado na área Operações.'
            : !costInRange ? outOfRangeText(range, 'registros de custo', costInfos)
            : custoTotal <= 0 ? `Os registros de ${range.label} não têm valor preenchido.` + headersText(abast.info.headers) : '',
        rotas: !tripInfo.total
            ? 'Nenhum percurso cadastrado na área Operações.'
            : !tripInfo.inRange ? outOfRangeText(range, 'percursos', [tripInfo])
            : tripInfo.c.dest < 0 ? 'Não encontrei a coluna de destino nos percursos.' + headersText(tripInfo.headers)
            : 'Nenhum destino preenchido nos percursos do período.',
        ranking: (!km.available && custoTotal <= 0) ? km.reason : 'Sem dados de veículos no período.'
    };

    // ---------- Detalhe de cada veículo (slides individuais e comparativo de gasto) ----------
    const detailMap = new Map();
    const dget = (label) => {
        const k = groupKey(label);
        if (!detailMap.has(k)) detailMap.set(k, { label, km: 0, trips: 0, liters: 0, fuel: 0, serv: 0, desp: 0, abastCount: 0 });
        return detailMap.get(k);
    };
    byVehKm.forEach(v => { const d = dget(v.label); d.km += v.km; d.trips += v.trips; });
    abast.byVeh.forEach(v => { const d = dget(v.label); d.fuel += v.total; d.liters += v.liters; d.abastCount += v.count; });
    serv.byVeh.forEach(v => { dget(v.label).serv += v.total; });
    desp.byVeh.forEach(v => { dget(v.label).desp += v.total; });
    const vehiclesDetail = Array.from(detailMap.values())
        .filter(d => d.label !== 'Sem veículo')
        .map(d => {
            const cost = d.fuel + d.serv + d.desp;
            return {
                ...d,
                km: Math.round(d.km * 10) / 10,
                liters: Math.round(d.liters * 10) / 10,
                cost,
                costPerKm: d.km > 0 && cost > 0 ? cost / d.km : null,
                kmPerLiter: d.km > 0 && d.liters > 0 ? d.km / d.liters : null
            };
        })
        .filter(d => d.km > 0 || d.cost > 0 || d.trips > 0)
        .sort((a, b) => (b.cost - a.cost) || (b.km - a.km));

    const any = veiculos > 0 || abast.count > 0 || serv.count > 0 || desp.count > 0 || (km.available && km.trips > 0);

    return {
        km,
        fleet: {
            available: any,
            reason: any ? '' : 'Nenhum dado da Frota no período.',
            reasons,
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
            ranking,
            vehiclesDetail,
            quality: {
                semVeiculo: resolve.stats.empty,
                naoIdentificados: Array.from(resolve.stats.unmatched.entries())
                    .sort((a, b) => b[1] - a[1])
                    .map(([nome, qtd]) => ({ nome, qtd }))
            }
        }
    };
}

// Últimos 3 meses (terminando no mês final do período escolhido; sem fim, no mês atual)
function computeMonths(range) {
    const ref = range.end || new Date();
    const out = [];
    for (let i = 2; i >= 0; i--) {
        const start = new Date(ref.getFullYear(), ref.getMonth() - i, 1, 0, 0, 0, 0);
        const end = new Date(ref.getFullYear(), ref.getMonth() - i + 1, 0, 23, 59, 59, 999);
        const r = { start, end, label: capitalize(start.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })), mode: 'month' };
        const st = computeRequestStats(r);
        const { km, fleet } = collectFleet(r);
        const c = fleet.available && fleet.custos ? fleet.custos : { combustivel: 0, servicos: 0, despesas: 0 };
        out.push({
            label: capitalize(start.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')) + '/' + String(start.getFullYear()).slice(2),
            long: r.label,
            solicitacoes: st.total,
            km: km.available ? km.totalKm : 0,
            fuel: c.combustivel, serv: c.servicos, desp: c.despesas
        });
    }
    return out;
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
    const { km, fleet } = collectFleet(range);
    const texts = readTexts();

    const months = computeMonths(range);

    _ctx = {
        range, stats, km, fleet, texts, months,
        generatedAt: new Date(),
        author: _currentUser?.name || 'SSOT'
    };

    const noData = stats.total === 0;
    const serieLabel = stats.series.mode === 'semana' ? 'por semana' : 'por mês';

    _slides = [
        { id: 'modelo1', label: 'Capa (modelo)', type: 'tpl', n: 1 },
        { id: 'modelo2', label: 'Missão, visão e valores (modelo)', type: 'tpl', n: 2 },
        { id: 'modelo3', label: 'Mapa estratégico (modelo)', type: 'tpl', n: 3 },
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
        { id: 'comparativo', label: 'Comparativo de gasto por veículo', type: 'comparativo', empty: !fleet.available || !(fleet.vehiclesDetail || []).some(v => v.cost > 0) },
        { id: 'meses', label: 'Últimos 3 meses (gráficos)', type: 'meses', empty: months.every(m => !m.solicitacoes && !m.km && !(m.fuel + m.serv + m.desp)) },
        ...((fleet.vehiclesDetail || []).slice(0, 12).map(v => ({
            id: 'veiculo-' + groupKey(v.label).replace(/[^a-z0-9]+/g, '-'),
            label: `Veículo: ${v.label}`, type: 'veiculo', vehicle: v, empty: false
        }))),
        { id: 'fim', label: 'Encerramento (modelo)', type: 'tpl', n: 13 }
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

function previewSlideHtmlInner(s) {
    const { stats, km, fleet, texts, range, generatedAt } = _ctx;
    const shell = (title, body) => `<div class="pres-slide"><div class="pres-head">${escapeHtml(title)}</div>${body}</div>`;
    const noData = (title, msg) => shell(title, `<div class="pres-body">${emptyHtml(msg)}</div>`);

    switch (s.type) {
        case 'tpl': {
            const title = s.n === 1
                ? `<div class="pres-tpl-title">${escapeHtml(texts.title)}</div>` : '';
            return `<div class="pres-slide pres-slide--tpl">
                <span class="pres-tpl-fallback">Slide ${s.n} do modelo</span>
                <img class="pres-tpl-img" src="${PREVIEW_DIR}previa-modelo-${s.n}.jpg" alt="" draggable="false" onerror="this.style.display='none'">
                ${title}
            </div>`;
        }

        case 'text':
            return `<div class="pres-slide">
                <div class="pres-head">Apresentação</div>
                <div class="pres-body pres-body--text"><b>${escapeHtml(texts.subtitle)}</b><br>${escapeHtml(texts.text).replace(/\n/g, '<br>')}</div>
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
            if (s.empty) return `<div class="pres-slide"><div class="pres-head">Km por veículo</div><div class="pres-body">${emptyHtml(km.reason || 'Nenhum percurso com km no período.')}</div></div>`;
            return `<div class="pres-slide">
                <div class="pres-head">Km total por veículo</div>
                <div class="pres-body pres-km">
                    <div class="pres-km-side">
                        <div class="pres-total-num">${nf(km.totalKm, 1)}</div>
                        <div class="pres-total-label">km rodados<br>${nf(km.trips)} percursos</div>
                    </div>
                    <div class="pres-km-chart">${barsHtml(km.vehicles.slice(0, 8), 'km', 'km')}</div>
                </div>
                ${qualityNote(fleet) ? `<div class="pres-note">${escapeHtml(qualityNote(fleet))}</div>` : ''}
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
            if (s.empty) return noData('Destinos dos percursos', fleet.reasons?.rotas || 'Nenhum percurso com destino no período.');
            return shell('Destinos mais frequentes', `<div class="pres-body">${barsHtml(fleet.destinos, 'value')}</div>`);

        case 'abast': {
            if (s.empty) return noData('Abastecimentos', fleet.reasons?.abast || 'Nenhum abastecimento no período.');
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
            if (s.empty) return noData('Custos da frota', fleet.reasons?.custos || 'Nenhum custo registrado no período.');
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
            if (s.empty) return noData('Ranking de veículos', fleet.reasons?.ranking || 'Sem dados de veículos no período.');
            const rowsHtml = fleet.ranking.slice(0, 6).map(r => `<tr>
                <td>${escapeHtml(r.label)}</td><td>${nf(r.km, 1)}</td><td>${nf(r.trips)}</td><td>${nf(r.liters, 1)}</td>
                <td>${brlCompact(r.cost)}</td><td>${r.costPerKm ? brl(r.costPerKm) : '—'}</td><td>${r.kmPerLiter ? nf(r.kmPerLiter, 1) : '—'}</td></tr>`).join('');
            return shell('Ranking de veículos', `<div class="pres-body"><table class="pres-table">
                <thead><tr><th>Veículo</th><th>Km</th><th>Perc.</th><th>Litros</th><th>Custo</th><th>R$/km</th><th>Km/L</th></tr></thead>
                <tbody>${rowsHtml}</tbody></table>${qualityNote(fleet) ? `<div class="pres-note">${escapeHtml(qualityNote(fleet))}</div>` : ''}</div>`);
        }

        case 'comparativo': {
            if (s.empty) return noData('Gasto por veículo', 'Sem custos por veículo no período.');
            const list = fleet.vehiclesDetail.filter(v => v.cost > 0).slice(0, 8);
            const max = Math.max(1, ...list.map(v => v.cost));
            const seg = (val, color) => val > 0 ? `<span class="pres-seg" style="width:${(val / max) * 100}%;background:#${color}" title="${brl(val)}"></span>` : '';
            return shell('Gasto por veículo', `<div class="pres-body"><div class="pres-bars">${list.map(v => `
                <div class="pres-bar-row">
                    <span class="pres-bar-label">${escapeHtml(v.label)}</span>
                    <span class="pres-bar-track pres-stack">${seg(v.fuel, COLOR.amber)}${seg(v.serv, COLOR.blue)}${seg(v.desp, COLOR.purple)}</span>
                    <span class="pres-bar-value">${brlCompact(v.cost)}</span>
                </div>`).join('')}</div>
                <div class="pres-legend-inline">
                    <span><i style="background:#${COLOR.amber}"></i>Combustível</span>
                    <span><i style="background:#${COLOR.blue}"></i>Serviços</span>
                    <span><i style="background:#${COLOR.purple}"></i>Despesas</span>
                </div></div>`);
        }

        case 'meses': {
            if (s.empty) return noData('Últimos 3 meses', 'Sem dados nos últimos 3 meses.');
            const ms = _ctx.months;
            const column = (title, getVal, fmt, colors) => {
                const max = Math.max(1, ...ms.map(m => getVal(m).reduce((a, b) => a + b, 0)));
                return `<div class="pres-mcol"><div class="pres-mtitle">${title}</div>
                    <div class="pres-mplot">${ms.map(m => {
                        const vals = getVal(m);
                        const total = vals.reduce((a, b) => a + b, 0);
                        const segs = vals.map((v, i) => v > 0 ? `<b style="height:${(v / total) * 100}%;background:#${colors[i]}"></b>` : '').join('');
                        return `<div class="pres-mbar"><em>${fmt(total)}</em><div class="pres-mfill" style="height:${Math.max(2, (total / max) * 78)}%">${segs}</div></div>`;
                    }).join('')}</div>
                    <div class="pres-mlabels">${ms.map(m => `<span>${escapeHtml(m.label)}</span>`).join('')}</div></div>`;
            };
            return shell('Últimos 3 meses', `<div class="pres-body"><div class="pres-months">
                ${column('Solicitações', m => [m.solicitacoes], v => nf(v), [COLOR.red])}
                ${column('Km rodados', m => [m.km], v => nf(v, 0), [COLOR.green])}
                ${column('Custo da frota', m => [m.fuel, m.serv, m.desp], v => brlCompact(v), [COLOR.amber, COLOR.blue, COLOR.purple])}
            </div>
            <div class="pres-legend-inline">
                <span><i style="background:#${COLOR.amber}"></i>Combustível</span>
                <span><i style="background:#${COLOR.blue}"></i>Serviços</span>
                <span><i style="background:#${COLOR.purple}"></i>Despesas</span>
            </div></div>`);
        }

        case 'veiculo': {
            const v = s.vehicle;
            const cards = [
                { v: v.km > 0 ? nf(v.km, 1) + ' km' : '—', l: 'Km rodados', c: COLOR.navy },
                { v: nf(v.trips), l: 'Percursos', c: COLOR.teal },
                { v: v.liters > 0 ? nf(v.liters, 1) + ' L' : '—', l: 'Litros', c: COLOR.amber },
                { v: v.fuel > 0 ? brlCompact(v.fuel) : '—', l: 'Combustível', c: COLOR.amber },
                { v: v.cost > 0 ? brlCompact(v.cost) : '—', l: 'Custo total', c: COLOR.red },
                { v: v.costPerKm ? brl(v.costPerKm) : '—', l: 'Custo por km', c: COLOR.green }
            ];
            const extra = [`Serviços ${brl(v.serv)}`, `Despesas ${brl(v.desp)}`, v.kmPerLiter ? `${nf(v.kmPerLiter, 1)} km/L` : ''].filter(Boolean).join(' · ');
            return shell(truncate(v.label, 40), `<div class="pres-body"><div class="pres-kpis pres-kpis--3">${cards.map(c =>
                `<div class="pres-kpi"><b style="color:#${c.c}">${escapeHtml(c.v)}</b><span>${c.l}</span></div>`).join('')}</div>
                <div class="pres-vnote">${escapeHtml(extra)}</div></div>`);
        }

    }
    return '';
}

// Slides de dados: acrescenta logo, rodapé e o fundo creme do primeiro slide (como no modelo)
function previewSlideHtml(s) {
    const html = previewSlideHtmlInner(s);
    if (s.type === 'tpl' || !_ctx) return html;
    const cream = s.id === _firstDataId ? ' pres-slide--cream' : '';
    const extra = `<span class="pres-foot">${escapeHtml(_ctx.range.label)}</span>` +
        `<img class="pres-logo" src="${PREVIEW_DIR}previa-logo.png" alt="" draggable="false" onerror="this.style.display='none'">`;
    return html
        .replace('<div class="pres-slide">', `<div class="pres-slide${cream}">`)
        .replace(/<\/div>\s*$/, extra + '</div>');
}

function renderPreview() {
    const box = document.getElementById('pres-preview');
    if (!box || !_ctx) return;

    const firstData = _slides.find(x => x.type !== 'tpl' && isIncluded(x));
    _firstDataId = firstData ? firstData.id : null;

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
            <div class="pres-stage" data-pres-open="${i}" title="Clique para ampliar">${previewSlideHtml(s)}</div>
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
// EXPORTAÇÃO — POWERPOINT (modelo HSF + PptxGenJS)
// ============================================================
// O modelo tem 20" × 11,25". Os slides foram desenhados numa grade de
// 13,33" × 7,5" e tudo (posição, tamanho, letra) é multiplicado por K.
const K = 1.5;
const SCALE_KEYS = ['x', 'y', 'w', 'h', 'rectRadius', 'rowH', 'paraSpaceAfter', 'paraSpaceBefore'];
const FONT_KEYS = ['fontSize', 'dataLabelFontSize', 'catAxisLabelFontSize', 'valAxisLabelFontSize', 'legendFontSize'];

function sx(o) {
    const r = { ...o };
    SCALE_KEYS.forEach(k => { if (typeof r[k] === 'number') r[k] *= K; });
    FONT_KEYS.forEach(k => { if (typeof r[k] === 'number') r[k] *= K; });
    if (Array.isArray(r.colW)) r.colW = r.colW.map(v => v * K);
    if (r.line && typeof r.line.width === 'number') r.line = { ...r.line, width: r.line.width * K };
    if (r.border && typeof r.border.pt === 'number') r.border = { ...r.border, pt: r.border.pt * K };
    return r;
}

// Área livre do slide (grade 13,33" × 7,5"): entre as laterais da barra de título,
// abaixo dela e acima do rodapé. O logo do modelo fica no canto inferior direito.
const AREA = { x: 1.35, w: 10.78, top: 1.5, bottom: 6.25 };

function put(slide, text, o) {
    slide.addText(text, { isTextBox: true, fontFace: 'Calibri', ...sx(o) });
}

function box(pptx, slide, type, o) {
    slide.addShape(pptx.shapes[type], sx(o));
}

function noDataSlide(slide, msg) {
    put(slide, msg, { x: AREA.x, y: 2.8, w: AREA.w, h: 1.2, fontSize: 22, color: COLOR.muted, align: 'center', valign: 'middle' });
}

function footerRange(slide) {
    put(slide, _ctx.range.label, { x: AREA.x, y: 6.72, w: 6, h: 0.3, fontSize: 11, color: COLOR.muted });
}

// Cartão com faixa colorida, valor e legenda
function statCard(pptx, slide, x, y, w, h, value, label, color, sizes = {}) {
    box(pptx, slide, 'ROUNDED_RECTANGLE', { x, y, w, h, rectRadius: 0.12, fill: { color: COLOR.white }, line: { color: COLOR.line, width: 1 } });
    box(pptx, slide, 'RECTANGLE', { x, y: y + h * 0.14, w: 0.08, h: h * 0.72, fill: { color }, line: { color } });
    put(slide, value, { x: x + 0.25, y: y + h * 0.1, w: w - 0.4, h: h * 0.52, fontSize: sizes.v || 38, bold: true, color, valign: 'middle', fit: 'shrink' });
    put(slide, label, { x: x + 0.25, y: y + h * 0.64, w: w - 0.4, h: h * 0.3, fontSize: sizes.l || 16, color: COLOR.text, valign: 'middle' });
}

function pptxBarChart(pptx, slide, labels, values, opts = {}) {
    // Em gráficos horizontais o 1º item fica embaixo; invertemos para o maior ficar no topo
    const horizontal = opts.horizontal !== false;
    const L = horizontal ? labels.slice().reverse() : labels.slice();
    const V = horizontal ? values.slice().reverse() : values.slice();
    const colors = horizontal
        ? labels.map((_, i) => BAR_PALETTE[i % BAR_PALETTE.length]).reverse()
        : labels.map((_, i) => BAR_PALETTE[i % BAR_PALETTE.length]);

    slide.addChart(pptx.charts.BAR, [{ name: opts.name || 'Total', labels: L, values: V }], sx({
        x: opts.x ?? AREA.x, y: opts.y ?? AREA.top, w: opts.w ?? AREA.w, h: opts.h ?? 4.7,
        barDir: horizontal ? 'bar' : 'col',
        barGapWidthPct: 45,
        chartColors: colors,
        showLegend: false,
        showTitle: false,
        showValue: true,
        dataLabelFontSize: 14,
        dataLabelFontBold: true,
        dataLabelColor: COLOR.text,
        dataLabelFontFace: 'Calibri',
        dataLabelFormatCode: opts.format || '#,##0',
        catAxisLabelFontSize: 14,
        catAxisLabelColor: COLOR.text,
        catAxisLabelFontFace: 'Calibri',
        valAxisHidden: true,
        valAxisLabelFontSize: 11,
        valGridLine: { style: 'none' },
        catGridLine: { style: 'none' }
    }));
}

// Barras empilhadas: series = [{ name, values, color }]
function pptxStackedBar(pptx, slide, labels, series, o = {}) {
    const horizontal = o.horizontal !== false;
    const L = horizontal ? labels.slice().reverse() : labels.slice();
    slide.addChart(pptx.charts.BAR, series.map(sr => ({
        name: sr.name,
        labels: L,
        values: (horizontal ? sr.values.slice().reverse() : sr.values.slice()).map(v => Math.round(v * 100) / 100)
    })), sx({
        x: o.x ?? AREA.x, y: o.y ?? AREA.top, w: o.w ?? AREA.w, h: o.h ?? 4.5,
        barDir: horizontal ? 'bar' : 'col',
        barGrouping: 'stacked',
        barGapWidthPct: 40,
        chartColors: series.map(sr => sr.color),
        showLegend: true,
        legendPos: 'b',
        legendFontSize: o.legendSize || 13,
        legendColor: COLOR.text,
        legendFontFace: 'Calibri',
        showTitle: false,
        showValue: false,
        catAxisLabelFontSize: o.catSize || 13,
        catAxisLabelColor: COLOR.text,
        catAxisLabelFontFace: 'Calibri',
        valAxisLabelFontSize: 10,
        valAxisLabelColor: COLOR.muted,
        valAxisLabelFormatCode: o.format || '"R$" #,##0',
        valGridLine: { color: 'E6D8C3', size: 0.5 },
        catGridLine: { style: 'none' }
    }));
}

// Colunas de uma cor só
function pptxColChart(pptx, slide, labels, values, color, o = {}) {
    slide.addChart(pptx.charts.BAR, [{ name: o.name || 'Total', labels, values: values.map(v => Math.round(v * 100) / 100) }], sx({
        x: o.x, y: o.y, w: o.w, h: o.h,
        barDir: 'col',
        barGapWidthPct: 45,
        chartColors: [color],
        showLegend: false,
        showTitle: false,
        showValue: true,
        dataLabelFontSize: 12,
        dataLabelFontBold: true,
        dataLabelColor: COLOR.text,
        dataLabelFontFace: 'Calibri',
        dataLabelFormatCode: o.format || '#,##0',
        catAxisLabelFontSize: 13,
        catAxisLabelColor: COLOR.text,
        catAxisLabelFontFace: 'Calibri',
        valAxisHidden: true,
        valGridLine: { style: 'none' },
        catGridLine: { style: 'none' }
    }));
}

function pptxDoughnut(pptx, slide, name, rows) {
    slide.addChart(pptx.charts.DOUGHNUT, [{
        name,
        labels: rows.map(r => r.label),
        values: rows.map(r => Math.round(r.value * 100) / 100)
    }], sx({
        x: AREA.x, y: AREA.top, w: 5.0, h: 4.7,
        holeSize: 58,
        chartColors: rows.map(r => r.color.replace('#', '')),
        showLegend: false,
        showTitle: false,
        showPercent: true,
        showValue: false,
        showLabel: false,
        dataLabelColor: COLOR.white,
        dataLabelFontSize: 16,
        dataLabelFontBold: true,
        dataLabelFontFace: 'Calibri'
    }));
}

// Título de cada slide de dados (vai na barra vermelha do modelo)
function slideTitle(s) {
    switch (s.type) {
        case 'text': return 'Apresentação';
        case 'total': return 'Total de solicitações';
        case 'series': return capitalize(s.label);
        case 'status': return 'Atendidas × recusadas';
        case 'top': return s.key === 'destinos' ? 'Principais destinos' : 'Principais setores';
        case 'km': return 'Km total por veículo';
        case 'frota': return 'Resumo da frota';
        case 'rotas': return 'Destinos mais frequentes';
        case 'abast': return 'Abastecimentos';
        case 'custos': return 'Custos da frota';
        case 'ranking': return 'Ranking de veículos';
        case 'comparativo': return 'Gasto por veículo';
        case 'meses': return 'Últimos 3 meses';
        case 'veiculo': return truncate(s.vehicle.label, 40);
        default: return 'SSOT';
    }
}

// Desenha só o CONTEÚDO do slide (fundo, barra de título e logo vêm do modelo)
function drawSlideBody(pptx, slide, s) {
    const { stats, km, fleet, texts, range } = _ctx;
    const X = AREA.x, W = AREA.w;

    switch (s.type) {
        case 'text': {
            box(pptx, slide, 'RECTANGLE', { x: X, y: 1.7, w: 0.09, h: 4.3, fill: { color: COLOR.red }, line: { color: COLOR.red } });
            put(slide, texts.subtitle, { x: X + 0.4, y: 1.6, w: W - 0.4, h: 0.6, fontSize: 20, bold: true, color: COLOR.red, valign: 'middle' });
            put(slide, texts.text, { x: X + 0.4, y: 2.3, w: W - 0.4, h: 3.8, fontSize: 22, color: COLOR.text, valign: 'top', paraSpaceAfter: 8, fit: 'shrink' });
            break;
        }

        case 'total': {
            if (s.empty) { noDataSlide(slide, 'Nenhuma solicitação no período.'); break; }
            put(slide, nf(stats.total), { x: X, y: 1.9, w: 4.6, h: 2.0, fontSize: 100, bold: true, color: COLOR.navy, align: 'center', valign: 'middle', fit: 'shrink' });
            put(slide, `solicitações\n${range.label}`, { x: X, y: 3.95, w: 4.6, h: 1.0, fontSize: 20, color: COLOR.muted, align: 'center', valign: 'top' });

            statusRows(stats).forEach((c, i) => {
                const col = i % 2, row = Math.floor(i / 2);
                const x = X + 5.0 + col * 3.0, y = 1.7 + row * 2.3;
                statCard(pptx, slide, x, y, 2.78, 2.05, nf(c.value), c.label, c.color.replace('#', ''), { v: 42, l: 16 });
            });
            break;
        }

        case 'series': {
            if (s.empty) { noDataSlide(slide, 'Sem dados no período.'); break; }
            pptxBarChart(pptx, slide, stats.series.labels, stats.series.values, { horizontal: false, name: 'Solicitações' });
            break;
        }

        case 'status': {
            if (s.empty) { noDataSlide(slide, 'Nenhuma solicitação no período.'); break; }
            const rows = statusRows(stats).filter(r => r.value > 0);
            pptxDoughnut(pptx, slide, 'Status', rows);

            statusRows(stats).forEach((r, i) => {
                const y = 1.8 + i * 0.85;
                const c = r.color.replace('#', '');
                box(pptx, slide, 'RECTANGLE', { x: X + 5.4, y: y + 0.12, w: 0.32, h: 0.32, fill: { color: c }, line: { color: c } });
                put(slide, r.label, { x: X + 5.9, y, w: 2.4, h: 0.56, fontSize: 20, color: COLOR.text, valign: 'middle' });
                put(slide, nf(r.value), { x: X + 8.3, y, w: 2.48, h: 0.56, fontSize: 24, bold: true, color: c, align: 'right', valign: 'middle' });
            });
            put(slide, `Taxa de atendimento: ${pct(stats.taxa)}`, { x: X + 5.4, y: 5.3, w: 5.38, h: 0.5, fontSize: 18, bold: true, color: COLOR.navy });
            put(slide, 'Atendidas ÷ (atendidas + recusadas)', { x: X + 5.4, y: 5.78, w: 5.38, h: 0.4, fontSize: 12, color: COLOR.muted });
            break;
        }

        case 'top': {
            if (s.empty) { noDataSlide(slide, 'Sem dados no período.'); break; }
            const list = stats[s.key];
            pptxBarChart(pptx, slide, list.map(i => i.label), list.map(i => i.value), { name: 'Solicitações' });
            break;
        }

        case 'km': {
            if (s.empty) { noDataSlide(slide, km.reason || 'Nenhum percurso com km no período.'); break; }
            put(slide, nf(km.totalKm, 1), { x: X, y: 1.9, w: 3.7, h: 1.8, fontSize: 58, bold: true, color: COLOR.navy, align: 'center', valign: 'middle', fit: 'shrink' });
            put(slide, `km rodados\n${nf(km.trips)} percursos · ${nf(km.vehicles.length)} veículos`, { x: X, y: 3.7, w: 3.7, h: 1.1, fontSize: 17, color: COLOR.muted, align: 'center', valign: 'top' });
            const top = km.vehicles.slice(0, 10);
            pptxBarChart(pptx, slide, top.map(v => v.label), top.map(v => v.km), { x: X + 3.9, y: AREA.top, w: W - 3.9, h: 4.4, name: 'Km', format: '#,##0.0' });
            if (km.vehicles.length > 10) {
                put(slide, `+ ${km.vehicles.length - 10} veículos não exibidos`, { x: X + 3.9, y: 5.95, w: W - 3.9, h: 0.3, fontSize: 11, color: COLOR.muted, align: 'right' });
            }
            if (qualityNote(fleet)) put(slide, qualityNote(fleet), { x: X, y: 6.3, w: 8.6, h: 0.3, fontSize: 11, color: COLOR.red });
            break;
        }

        case 'frota': {
            if (s.empty) { noDataSlide(slide, fleet.reason || 'Sem dados da Frota.'); break; }
            const kmTotal = km.available ? km.totalKm : 0;
            const cards = [
                { v: nf(fleet.veiculos), l: 'Veículos cadastrados', c: COLOR.blue },
                { v: nf(km.available ? km.trips : 0), l: 'Percursos', c: COLOR.teal },
                { v: kmTotal > 0 ? nf(kmTotal, 1) : '—', l: 'Km rodados', c: COLOR.navy },
                { v: nf(fleet.abast.liters, 1), l: 'Litros abastecidos', c: COLOR.amber },
                { v: brlCompact(fleet.custos.total), l: 'Custo total', c: COLOR.red },
                { v: kmTotal > 0 && fleet.custos.total > 0 ? brl(fleet.custos.total / kmTotal) : '—', l: 'Custo por km', c: COLOR.green }
            ];
            const cw = (W - 2 * 0.22) / 3;
            cards.forEach((c, i) => {
                const col = i % 3, row = Math.floor(i / 3);
                statCard(pptx, slide, X + col * (cw + 0.22), 1.65 + row * 2.3, cw, 2.1, c.v, c.l, c.c, { v: 36, l: 15 });
            });
            break;
        }

        case 'rotas': {
            if (s.empty) { noDataSlide(slide, fleet.reasons?.rotas || 'Nenhum percurso com destino no período.'); break; }
            pptxBarChart(pptx, slide, fleet.destinos.map(d => d.label), fleet.destinos.map(d => d.value), { name: 'Percursos' });
            break;
        }

        case 'abast': {
            if (s.empty) { noDataSlide(slide, fleet.reasons?.abast || 'Nenhum abastecimento no período.'); break; }
            const a = fleet.abast;
            put(slide, brlCompact(a.total), { x: X, y: 1.9, w: 3.7, h: 1.6, fontSize: 48, bold: true, color: COLOR.navy, align: 'center', valign: 'middle', fit: 'shrink' });
            put(slide, `${nf(a.liters, 1)} litros · ${nf(a.count)} abastecimentos` + (a.pricePerLiter ? `\nmédia ${brl(a.pricePerLiter)} por litro` : ''),
                { x: X, y: 3.5, w: 3.7, h: 1.3, fontSize: 15, color: COLOR.muted, align: 'center', valign: 'top' });
            if (a.porVeiculo.length) {
                pptxBarChart(pptx, slide, a.porVeiculo.map(v => v.label), a.porVeiculo.map(v => v.total),
                    { x: X + 3.9, y: AREA.top, w: W - 3.9, h: 4.6, name: 'Gasto (R$)', format: '"R$" #,##0' });
            }
            break;
        }

        case 'custos': {
            if (s.empty) { noDataSlide(slide, fleet.reasons?.custos || 'Nenhum custo registrado no período.'); break; }
            const c = fleet.custos;
            const rows = [
                { label: 'Combustível', value: c.combustivel, color: COLOR.amber },
                { label: 'Serviços', value: c.servicos, color: COLOR.blue },
                { label: 'Despesas', value: c.despesas, color: COLOR.purple }
            ];
            pptxDoughnut(pptx, slide, 'Custos', rows.filter(r => r.value > 0));
            rows.forEach((r, i) => {
                const y = 1.9 + i * 0.9;
                box(pptx, slide, 'RECTANGLE', { x: X + 5.4, y: y + 0.12, w: 0.32, h: 0.32, fill: { color: r.color }, line: { color: r.color } });
                put(slide, r.label, { x: X + 5.9, y, w: 2.4, h: 0.56, fontSize: 20, color: COLOR.text, valign: 'middle' });
                put(slide, brl(r.value), { x: X + 8.0, y, w: 2.78, h: 0.56, fontSize: 20, bold: true, color: r.color, align: 'right', valign: 'middle' });
            });
            put(slide, `Total: ${brl(c.total)}`, { x: X + 5.4, y: 4.9, w: 5.38, h: 0.6, fontSize: 22, bold: true, color: COLOR.navy });
            break;
        }

        case 'comparativo': {
            if (s.empty) { noDataSlide(slide, 'Sem custos por veículo no período.'); break; }
            const list = fleet.vehiclesDetail.filter(v => v.cost > 0).slice(0, 8);
            pptxStackedBar(pptx, slide, list.map(v => `${v.label} (${brlCompact(v.cost)})`), [
                { name: 'Combustível', values: list.map(v => v.fuel), color: COLOR.amber },
                { name: 'Serviços', values: list.map(v => v.serv), color: COLOR.blue },
                { name: 'Despesas', values: list.map(v => v.desp), color: COLOR.purple }
            ], { h: 4.6 });
            if (qualityNote(fleet)) put(slide, qualityNote(fleet), { x: X, y: 6.3, w: 8.6, h: 0.3, fontSize: 11, color: COLOR.red });
            break;
        }

        case 'meses': {
            if (s.empty) { noDataSlide(slide, 'Sem dados nos últimos 3 meses.'); break; }
            const ms = _ctx.months;
            const labels = ms.map(m => m.label);
            const gap = 0.25, cw = (W - 2 * gap) / 3;
            const titles = ['Solicitações', 'Km rodados', 'Custo da frota'];
            titles.forEach((t, i) => put(slide, t, { x: X + i * (cw + gap), y: 1.5, w: cw, h: 0.45, fontSize: 18, bold: true, color: COLOR.navy, align: 'center', valign: 'middle' }));
            pptxColChart(pptx, slide, labels, ms.map(m => m.solicitacoes), COLOR.red, { x: X, y: 1.95, w: cw, h: 4.2, name: 'Solicitações' });
            pptxColChart(pptx, slide, labels, ms.map(m => m.km), COLOR.green, { x: X + cw + gap, y: 1.95, w: cw, h: 4.2, name: 'Km', format: '#,##0' });
            pptxStackedBar(pptx, slide, labels, [
                { name: 'Combustível', values: ms.map(m => m.fuel), color: COLOR.amber },
                { name: 'Serviços', values: ms.map(m => m.serv), color: COLOR.blue },
                { name: 'Despesas', values: ms.map(m => m.desp), color: COLOR.purple }
            ], { horizontal: false, x: X + 2 * (cw + gap), y: 1.95, w: cw, h: 4.2, legendSize: 11, catSize: 13 });
            break;
        }

        case 'veiculo': {
            const v = s.vehicle;
            const cards = [
                { v: v.km > 0 ? nf(v.km, 1) + ' km' : '—', l: 'Km rodados', c: COLOR.navy },
                { v: nf(v.trips), l: 'Percursos', c: COLOR.teal },
                { v: v.liters > 0 ? nf(v.liters, 1) + ' L' : '—', l: 'Litros', c: COLOR.amber },
                { v: v.fuel > 0 ? brlCompact(v.fuel) : '—', l: 'Combustível', c: COLOR.amber },
                { v: v.cost > 0 ? brlCompact(v.cost) : '—', l: 'Custo total', c: COLOR.red },
                { v: v.costPerKm ? brl(v.costPerKm) : '—', l: 'Custo por km', c: COLOR.green }
            ];
            const cw = 3.05, ch = 1.35;
            cards.forEach((c, i) => {
                const col = i % 2, row = Math.floor(i / 2);
                statCard(pptx, slide, X + col * (cw + 0.2), 1.6 + row * (ch + 0.15), cw, ch, c.v, c.l, c.c, { v: 26, l: 13 });
            });

            const parts = [
                { label: 'Combustível', value: v.fuel, color: COLOR.amber },
                { label: 'Serviços', value: v.serv, color: COLOR.blue },
                { label: 'Despesas', value: v.desp, color: COLOR.purple }
            ];
            const rx = X + 2 * cw + 0.6;
            if (v.cost > 0) {
                slide.addChart(pptx.charts.DOUGHNUT, [{ name: 'Custos', labels: parts.filter(p => p.value > 0).map(p => p.label), values: parts.filter(p => p.value > 0).map(p => Math.round(p.value * 100) / 100) }], sx({
                    x: rx, y: 1.5, w: 4.0, h: 3.2, holeSize: 55,
                    chartColors: parts.filter(p => p.value > 0).map(p => p.color),
                    showLegend: false, showTitle: false, showPercent: true, showValue: false, showLabel: false,
                    dataLabelColor: COLOR.white, dataLabelFontSize: 14, dataLabelFontBold: true, dataLabelFontFace: 'Calibri'
                }));
                parts.forEach((p, i) => {
                    const y = 4.8 + i * 0.42;
                    box(pptx, slide, 'RECTANGLE', { x: rx + 0.1, y: y + 0.08, w: 0.24, h: 0.24, fill: { color: p.color }, line: { color: p.color } });
                    put(slide, p.label, { x: rx + 0.45, y, w: 1.7, h: 0.4, fontSize: 14, color: COLOR.text, valign: 'middle' });
                    put(slide, brl(p.value), { x: rx + 2.1, y, w: 1.9, h: 0.4, fontSize: 14, bold: true, color: p.color, align: 'right', valign: 'middle' });
                });
            } else {
                put(slide, 'Sem custos registrados para este veículo no período.', { x: rx, y: 2.4, w: 4.0, h: 1.2, fontSize: 16, color: COLOR.muted, align: 'center', valign: 'middle' });
            }
            if (v.kmPerLiter) put(slide, `Consumo médio: ${nf(v.kmPerLiter, 1)} km/L`, { x: X, y: 6.3, w: 6, h: 0.3, fontSize: 12, color: COLOR.muted });
            break;
        }

        case 'ranking': {
            if (s.empty) { noDataSlide(slide, fleet.reasons?.ranking || 'Sem dados de veículos no período.'); break; }
            const head = ['Veículo', 'Km', 'Percursos', 'Litros', 'Custo', 'R$/km', 'Km/L'].map((t, i) => ({
                text: t,
                options: { bold: true, color: COLOR.white, fill: { color: COLOR.red }, align: i === 0 ? 'left' : 'right' }
            }));
            const body = fleet.ranking.map((r, idx) => {
                const fill = { color: idx % 2 ? 'FBF1E0' : COLOR.white };
                const cell = (text, i) => ({ text, options: { fill, color: COLOR.text, align: i === 0 ? 'left' : 'right' } });
                return [
                    r.label, nf(r.km, 1), nf(r.trips), nf(r.liters, 1), brl(r.cost),
                    r.costPerKm ? brl(r.costPerKm) : '—', r.kmPerLiter ? nf(r.kmPerLiter, 1) : '—'
                ].map(cell);
            });
            slide.addTable([head, ...body], sx({
                x: X, y: AREA.top, w: W, colW: [3.2, 1.3, 1.4, 1.2, 1.7, 1.2, 0.78],
                rowH: 0.46, fontFace: 'Calibri', fontSize: 13, valign: 'middle',
                border: { type: 'solid', pt: 0.75, color: COLOR.line }
            }));
            put(slide, 'R$/km = custo total (combustível + serviços + despesas) ÷ km rodados · Km/L = km ÷ litros abastecidos',
                { x: X, y: 5.95, w: W, h: 0.3, fontSize: 11, color: COLOR.muted });
            if (qualityNote(fleet)) put(slide, qualityNote(fleet), { x: X, y: 6.3, w: 8.6, h: 0.3, fontSize: 11, color: COLOR.red });
            break;
        }
    }

    footerRange(slide);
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
        let JSZip, templateBuffer;
        try {
            JSZip = await loadJSZip();
        } catch (e) {
            await sstAlert('Não foi possível carregar a biblioteca de compactação (JSZip). Verifique a internet e tente de novo.', 'Biblioteca indisponível', 'warning');
            return;
        }
        try {
            templateBuffer = await fetchTemplate();
        } catch (e) {
            await sstAlert('Não encontrei o arquivo MODELO_HSF.pptx no site.\n\nColoque-o na mesma pasta do index.html (raiz do site) e tente de novo.', 'Modelo não encontrado', 'warning');
            return;
        }

        const dataSlides = chosen.filter(s => s.type !== 'tpl');

        const buffer = await buildFromTemplate({
            templateBuffer,
            PptxGenJS: window.PptxGenJS,
            JSZip,
            slides: dataSlides.map(s => ({
                title: slideTitle(s),
                draw: (pptx, slide) => drawSlideBody(pptx, slide, s)
            })),
            keepSlides: chosen.filter(s => s.type === 'tpl').map(s => s.n),
            coverTitle: _ctx.texts.title,
            meta: { title: _ctx.texts.title, author: _ctx.author }
        });

        const stamp = new Date().toISOString().slice(0, 10);
        const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `SSOT-Apresentacao-${stamp}.pptx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);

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
// ESTILO DA PRÉ-VISUALIZAÇÃO (acompanha o modelo: barra vermelha, fundo claro)
// ============================================================
function injectPreviewStyle() {
    if (document.getElementById('pres-modelo-style')) return;
    const st = document.createElement('style');
    st.id = 'pres-modelo-style';
    st.textContent = `
        .pres-slide { background: #FFFFFF; color: #3C1810; }
        .pres-slide--cream { background: #FFF8E8; }
        .pres-head {
            margin: 2.7cqw 9cqw 0 10cqw; padding: 0; height: 4.2cqw;
            display: flex; align-items: center; justify-content: center;
            background: #C0504D; color: #FFFFFF; border: 0;
            font-size: 2.6cqw; font-weight: 400;
            text-shadow: 0.12cqw 0.12cqw 0.3cqw rgba(0,0,0,.45);
        }
        .pres-body { padding: 2cqw 10cqw 7cqw; }
        .pres-body--text { margin: 2.5cqw 10cqw 0; padding: 0 3cqw; border-left: 1cqw solid #C0504D; justify-content: flex-start; font-size: 2.4cqw; line-height: 1.4; max-height: 36cqw; overflow: hidden; flex: 0 1 auto; }
        .pres-body--text b { display: block; margin-bottom: 1cqw; color: #C0504D; font-size: 2.6cqw; }
        .pres-empty, .pres-total-label, .pres-legend-note { color: #8A7466; }
        .pres-total-num, .pres-donut span { color: #3C1810; }
        .pres-donut::before { background: #FFFFFF; }
        .pres-kpi { border-color: #E6D8C3; }
        .pres-kpi span { color: #3C1810; }
        .pres-bar-track { background: #F4EADA; }
        .pres-table th { background: #C0504D; }
        .pres-table td { border-bottom-color: #E6D8C3; }
        .pres-table tbody tr:nth-child(even) td { background: #FBF1E0; }

        .pres-stack { display: flex; }
        .pres-seg { display: block; height: 100%; }
        .pres-legend-inline { display: flex; gap: 2.5cqw; margin-top: 1.6cqw; font-size: 1.3cqw; color: #3C1810; align-items: center; justify-content: center; }
        .pres-legend-inline i { display: inline-block; width: 1.2cqw; height: 1.2cqw; border-radius: .3cqw; margin-right: .6cqw; vertical-align: -.1cqw; }
        .pres-months { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 2cqw; height: 31cqw; }
        .pres-mcol { display: flex; flex-direction: column; min-width: 0; }
        .pres-mtitle { font-weight: 700; font-size: 1.5cqw; text-align: center; margin-bottom: .8cqw; color: #3C1810; }
        .pres-mplot { flex: 1; display: flex; align-items: flex-end; justify-content: space-around; gap: 1cqw; border-bottom: .15cqw solid #E6D8C3; min-height: 0; }
        .pres-mbar { flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; min-width: 0; }
        .pres-mbar em { font-style: normal; font-size: 1.1cqw; font-weight: 700; color: #3C1810; margin-bottom: .4cqw; white-space: nowrap; }
        .pres-mfill { width: 68%; display: flex; flex-direction: column-reverse; border-radius: .3cqw .3cqw 0 0; overflow: hidden; background: transparent; }
        .pres-mfill b { display: block; width: 100%; }
        .pres-mlabels { display: flex; justify-content: space-around; font-size: 1.1cqw; color: #8A7466; padding-top: .5cqw; }
        .pres-vnote { margin-top: 1.6cqw; text-align: center; font-size: 1.4cqw; color: #8A7466; }
        .pres-note { position: absolute; left: 10cqw; bottom: 8cqw; right: 20cqw; font-size: 1.1cqw; color: #C0504D; }

        /* logo e rodapé dos slides de dados */
        .pres-logo { position: absolute; left: 86.8cqw; top: 47.5cqw; width: 8.75cqw; pointer-events: none; }
        .pres-foot { position: absolute; left: 10cqw; top: 50.4cqw; font-size: 1.15cqw; color: #8A7466; }

        /* slides do modelo (imagem de prévia) */
        .pres-slide--tpl { background: #3C1810; color: #FFF8E8; align-items: center; justify-content: center; }
        .pres-tpl-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
        .pres-tpl-fallback { font-size: 3cqw; opacity: .8; }
        .pres-tpl-title {
            position: absolute; left: 11.43cqw; top: 18.8cqw; width: 45.7cqw;
            font-family: "Nunito", "Poppins", "Segoe UI", Arial, sans-serif;
            font-size: 6.67cqw; line-height: 6.2cqw; font-weight: 700; color: #FFF8E8;
        }

        /* clique para ampliar */
        .pres-stage { cursor: zoom-in; }

        /* visualizador em tela cheia */
        .pres-viewer {
            position: fixed; inset: 0; z-index: 3500; background: rgba(20, 10, 6, 0.88);
            display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 16px;
        }
        .pres-viewer-bar {
            width: min(94vw, calc(80vh * 16 / 9)); display: flex; align-items: center; gap: 12px; color: #fff; font-size: 0.95rem;
        }
        .pres-viewer-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
        .pres-viewer-flag { font-size: 0.75rem; background: #C0504D; padding: 2px 8px; border-radius: 10px; }
        .pres-viewer-stage { width: min(94vw, calc(80vh * 16 / 9)); container-type: inline-size; box-shadow: 0 6px 30px rgba(0,0,0,.5); }
        .pres-viewer-stage .pres-slide { box-shadow: none; }
        .pres-viewer-btn {
            background: rgba(255,255,255,.14); color: #fff; border: 0; border-radius: 8px;
            padding: 8px 14px; font-size: 0.95rem; cursor: pointer;
        }
        .pres-viewer-btn:hover { background: rgba(255,255,255,.28); }
        .pres-viewer-btn:disabled { opacity: .35; cursor: default; }
        .pres-viewer-nav { display: flex; gap: 10px; align-items: center; color: #fff; }
    `;
    document.head.appendChild(st);
}

// ============================================================
// VISUALIZADOR (todos os slides, com setas)
// ============================================================
let _viewerIdx = -1;

function viewerRender() {
    const v = document.getElementById('pres-viewer');
    if (!v || !_slides.length) return;
    const s = _slides[_viewerIdx];
    const on = isIncluded(s);
    v.querySelector('.pres-viewer-title').textContent = `${_viewerIdx + 1}/${_slides.length} · ${s.label}`;
    v.querySelector('.pres-viewer-flag').style.display = on ? 'none' : '';
    v.querySelector('.pres-viewer-stage').innerHTML = previewSlideHtml(s);
    v.querySelector('[data-pres-prev]').disabled = _viewerIdx <= 0;
    v.querySelector('[data-pres-next]').disabled = _viewerIdx >= _slides.length - 1;
}

function viewerMove(delta) {
    const n = _viewerIdx + delta;
    if (n < 0 || n >= _slides.length) return;
    _viewerIdx = n;
    viewerRender();
}

function closeViewer() {
    document.getElementById('pres-viewer')?.remove();
    _viewerIdx = -1;
}

function openViewer(index) {
    if (!_slides.length || index < 0 || index >= _slides.length) return;
    closeViewer();
    _viewerIdx = index;

    const v = document.createElement('div');
    v.id = 'pres-viewer';
    v.className = 'pres-viewer';
    v.innerHTML = `
        <div class="pres-viewer-bar">
            <span class="pres-viewer-title"></span>
            <span class="pres-viewer-flag">fora do arquivo</span>
            <button type="button" class="pres-viewer-btn" data-pres-close>Fechar ✕</button>
        </div>
        <div class="pres-viewer-stage"></div>
        <div class="pres-viewer-nav">
            <button type="button" class="pres-viewer-btn" data-pres-prev>◀ Anterior</button>
            <button type="button" class="pres-viewer-btn" data-pres-next>Próximo ▶</button>
        </div>`;
    v.addEventListener('click', (e) => {
        if (e.target === v || e.target.closest('[data-pres-close]')) closeViewer();
        else if (e.target.closest('[data-pres-prev]')) viewerMove(-1);
        else if (e.target.closest('[data-pres-next]')) viewerMove(1);
    });
    document.body.appendChild(v);
    viewerRender();
}

let _viewerKeys = false;
function bindViewerKeys() {
    if (_viewerKeys) return;
    _viewerKeys = true;
    document.addEventListener('keydown', (e) => {
        if (_viewerIdx < 0) return;
        if (e.key === 'Escape') closeViewer();
        else if (e.key === 'ArrowLeft') viewerMove(-1);
        else if (e.key === 'ArrowRight') viewerMove(1);
    });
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
    injectPreviewStyle();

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

    bindViewerKeys();
    document.getElementById('pres-preview')?.addEventListener('click', (e) => {
        const st = e.target.closest('[data-pres-open]');
        if (st) openViewer(parseInt(st.getAttribute('data-pres-open'), 10));
    });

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
    looseDate, parseNumeric, collectFleet, computeRequestStats, buildTimeSeries, topList
};
