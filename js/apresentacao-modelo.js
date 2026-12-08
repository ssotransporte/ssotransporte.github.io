// ============================================================
// SSOT - APRESENTAÇÃO · MODELO HSF (v1.0)
//
// Abre o arquivo MODELO_HSF.pptx e monta a apresentação em cima dele:
//   • slides 1, 2 e 3 do modelo ficam exatamente como estão
//   • os slides de dados entram a partir do slide 4, usando o fundo e a
//     barra vermelha do modelo como TÍTULO de cada slide
//   • o último slide do modelo ("Obrigado") continua no final
//
// Como funciona: o conteúdo de cada slide (textos, cartões, gráficos
// editáveis, tabelas) é desenhado com o PptxGenJS e depois "transplantado"
// para uma cópia do slide-modelo, sem mexer em fundo, logo ou layout.
//
// Este arquivo não depende do Firebase nem do resto do SSOT.
// ============================================================

const JSZIP_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';

// Arquivo do modelo (fica na mesma pasta do index.html)
export const TEMPLATE_URL = 'MODELO_HSF.pptx';

// Slides do modelo
const TPL = {
    firstFixed: [1, 2, 3],   // capa, missão/visão/valores, mapa estratégico
    dataFirst: 4,            // fundo creme + barra vermelha
    dataOther: 5,            // fundo branco + barra vermelha
    dataLast: 12,
    end: 13                  // "Obrigado"
};

// Medidas do modelo (EMU)
export const EMU = 914400;
export const SLIDE_W_IN = 20;       // 18288000 EMU
export const SLIDE_H_IN = 11.25;    // 10287000 EMU

// ------------------------------------------------------------
// Carregamento do JSZip (o PptxGenJS não o expõe)
// ------------------------------------------------------------
let _jszipPromise = null;
export function loadJSZip() {
    if (typeof window !== 'undefined' && window.JSZip) return Promise.resolve(window.JSZip);
    if (_jszipPromise) return _jszipPromise;
    _jszipPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = JSZIP_URL;
        s.onload = () => (window.JSZip ? resolve(window.JSZip) : reject(new Error('JSZip indisponível.')));
        s.onerror = () => { _jszipPromise = null; reject(new Error('Não foi possível carregar a biblioteca JSZip.')); };
        document.head.appendChild(s);
    });
    return _jszipPromise;
}

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------
const xmlEsc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const slidePath = (n) => `ppt/slides/slide${n}.xml`;
const slideRelsPath = (n) => `ppt/slides/_rels/slide${n}.xml.rels`;

async function readText(zip, path) {
    const f = zip.file(path);
    if (!f) throw new Error(`O modelo não tem o arquivo ${path}. Use o MODELO_HSF.pptx original.`);
    return f.async('string');
}

// Tamanho do título, em pt, para caber em uma linha da barra (máx. 44 pt, como no modelo)
export function titleFontSize(title) {
    const chars = Math.max(1, String(title || '').length);
    const usablePt = 1100;                       // largura útil da barra (≈ 15,3")
    const fit = Math.floor(usablePt / (chars * 0.54));
    const pt = Math.min(44, fit);
    return Math.max(22, pt - (pt % 2));
}

// Troca o parágrafo vazio da barra vermelha pelo título (texto branco)
function fillTitleBar(xml, title) {
    const re = /(<p:sp><p:nvSpPr><p:cNvPr id="13" name="CaixaDeTexto 12"\/>[\s\S]*?<p:txBody>)([\s\S]*?)(<\/p:txBody>)/;
    const m = xml.match(re);
    if (!m) throw new Error('Barra de título não encontrada no slide-modelo.');

    const sz = titleFontSize(title) * 100;       // 4400 → 44 pt
    // texto branco, sem contorno, com a sombra suave que o modelo já usa
    const rPr = `<a:rPr lang="pt-BR" sz="${sz}" b="0" dirty="0">` +
        '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>' +
        '<a:effectLst><a:outerShdw blurRad="63500" dir="3600000" algn="tl" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="45000"/></a:srgbClr></a:outerShdw></a:effectLst>' +
        '</a:rPr>';

    const body =
        '<a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0" anchor="ctr"><a:noAutofit/></a:bodyPr>' +
        '<a:lstStyle/>' +
        `<a:p><a:pPr algn="ctr"/><a:r>${rPr}<a:t>${xmlEsc(title)}</a:t></a:r></a:p>`;

    return xml.replace(re, (_, a, _b, c) => a + body + c);
}

// ------------------------------------------------------------
// Remoção de slides do modelo
// ------------------------------------------------------------
function relTargetsOf(relsXml) {
    const out = [];
    const re = /<Relationship\b[^>]*>/g;
    let m;
    while ((m = re.exec(relsXml))) {
        const id = (m[0].match(/\bId="([^"]+)"/) || [])[1];
        const type = (m[0].match(/\bType="([^"]+)"/) || [])[1] || '';
        const target = (m[0].match(/\bTarget="([^"]+)"/) || [])[1];
        const mode = (m[0].match(/\bTargetMode="([^"]+)"/) || [])[1];
        out.push({ id, type, target, mode, raw: m[0] });
    }
    return out;
}

// Resolve o alvo de uma relação (absoluto "/ppt/..." ou relativo "../charts/...")
function resolveTarget(baseDir, target) {
    const parts = (String(target || '').startsWith('/') ? String(target).slice(1) : baseDir + target).split('/');
    const stack = [];
    parts.forEach(p => { if (p === '..') stack.pop(); else if (p && p !== '.') stack.push(p); });
    return stack.join('/');
}

// Descobre o rId do slide N em presentation.xml.rels
function presRelFor(presRels, n) {
    const rel = relTargetsOf(presRels).find(r => r.target === `slides/slide${n}.xml`);
    return rel ? rel.id : null;
}

// Apaga as mídias que ficaram sem uso depois de remover slides
async function pruneMedia(zip) {
    const used = new Set();
    const relFiles = Object.keys(zip.files).filter(p => p.endsWith('.rels'));
    for (const rf of relFiles) {
        const dir = rf.replace(/_rels\/[^/]+$/, '');
        const xml = await zip.file(rf).async('string');
        relTargetsOf(xml).forEach(r => {
            if (!r.target || r.mode === 'External') return;
            const parts = (r.target.startsWith('/') ? r.target.slice(1) : dir + r.target).split('/');
            const stack = [];
            parts.forEach(p => { if (p === '..') stack.pop(); else if (p && p !== '.') stack.push(p); });
            used.add(stack.join('/'));
        });
    }
    Object.keys(zip.files).forEach(p => {
        if (p.startsWith('ppt/media/') && !used.has(p)) zip.remove(p);
    });
}

// ------------------------------------------------------------
// Transplante: slide gerado pelo PptxGenJS → cópia do slide-modelo
// ------------------------------------------------------------
function extractBody(slideXml) {
    const m = slideXml.match(/<p:grpSpPr>[\s\S]*?<\/p:grpSpPr>([\s\S]*)<\/p:spTree>/);
    return m ? m[1] : '';
}

// Evita ids repetidos: os formas do modelo usam 1..13; os gerados passam a 100+
function shiftIds(body) {
    return body.replace(/<p:cNvPr id="(\d+)"/g, (_, id) => `<p:cNvPr id="${parseInt(id, 10) + 100}"`);
}

/**
 * @param {object} o
 * @param {ArrayBuffer} o.templateBuffer   conteúdo do MODELO_HSF.pptx
 * @param {Function}    o.PptxGenJS        classe do PptxGenJS
 * @param {Function}    o.JSZip            classe do JSZip
 * @param {Array}       o.slides           [{ title, draw(pptx, slide) }]  (slides de dados)
 * @param {number[]}    o.keepSlides       slides do modelo a manter (1, 2, 3 e/ou 13 = "Obrigado")
 * @param {string}      o.coverTitle       se for diferente de "Transporte HSF", troca o texto da capa
 * @param {object}      o.meta             { title, author, subject }
 * @returns {Promise<ArrayBuffer>}
 */
export async function buildFromTemplate(o) {
    const { templateBuffer, PptxGenJS, JSZip, slides } = o;
    if (!templateBuffer) throw new Error('Modelo não carregado.');
    if (!PptxGenJS || !JSZip) throw new Error('Bibliotecas de apresentação não carregadas.');

    const tpl = await JSZip.loadAsync(templateBuffer);

    // ---------- 1) corpo de cada slide, desenhado pelo PptxGenJS ----------
    const gen = new PptxGenJS();
    gen.defineLayout({ name: 'HSF', width: SLIDE_W_IN, height: SLIDE_H_IN });
    gen.layout = 'HSF';
    slides.forEach(s => { const sl = gen.addSlide(); s.draw(gen, sl); });

    let genZip = null;
    if (slides.length) {
        const buf = await gen.write({ outputType: 'arraybuffer' });
        genZip = await JSZip.loadAsync(buf);
    }

    // ---------- 2) pontos de partida (lidos antes de apagar os slides) ----------
    const baseCream = await readText(tpl, slidePath(TPL.dataFirst));
    const baseWhite = await readText(tpl, slidePath(TPL.dataOther));
    const baseRelsCream = await readText(tpl, slideRelsPath(TPL.dataFirst));
    const baseRelsWhite = await readText(tpl, slideRelsPath(TPL.dataOther));

    let pres = await readText(tpl, 'ppt/presentation.xml');
    let presRels = await readText(tpl, 'ppt/_rels/presentation.xml.rels');
    let types = await readText(tpl, '[Content_Types].xml');

    // ---------- 3) remove slides do modelo que não serão usados ----------
    const removeSlide = (n) => {
        const rid = presRelFor(presRels, n);
        if (rid) {
            presRels = presRels.replace(new RegExp(`<Relationship\\b[^>]*\\bId="${rid}"[^>]*/>`), '');
            pres = pres.replace(new RegExp(`<p:sldId\\b[^>]*r:id="${rid}"[^>]*/>`), '');
        }
        tpl.remove(slidePath(n));
        tpl.remove(slideRelsPath(n));
        types = types.replace(new RegExp(`<Override PartName="/ppt/slides/slide${n}\\.xml"[^>]*/>`), '');
    };

    const keep = new Set(Array.isArray(o.keepSlides) ? o.keepSlides : [...TPL.firstFixed, TPL.end]);
    for (let n = TPL.dataFirst; n <= TPL.dataLast; n++) removeSlide(n);
    [...TPL.firstFixed, TPL.end].forEach(n => { if (!keep.has(n)) removeSlide(n); });

    // Título da capa (só quando a pessoa digitou algo diferente do modelo)
    if (keep.has(1) && o.coverTitle && o.coverTitle.trim() && o.coverTitle.trim() !== 'Transporte HSF') {
        const s1 = await readText(tpl, slidePath(1));
        tpl.file(slidePath(1), s1.replace('<a:t>Transporte HSF</a:t>', `<a:t>${xmlEsc(o.coverTitle.trim())}</a:t>`));
    }

    // ---------- 4) cria os slides de dados ----------
    const newSlideIds = [];
    let sldIdNext = 300;
    let relNext = 300;
    const chartTypes = new Set();
    let needXlsx = false;

    for (let i = 0; i < slides.length; i++) {
        const spec = slides[i];
        const gSlide = await readText(genZip, slidePath(i + 1));
        const gRels = relTargetsOf(await readText(genZip, slideRelsPath(i + 1)));

        // rels do slide gerado → novos rIds; copia gráficos e planilhas embutidas
        const idMap = {};
        let relsOut = '';
        for (const r of gRels) {
            if (/\/slideLayout$/.test(r.type) || /\/notesSlide$/.test(r.type)) continue;
            const newId = `rId${relNext++}`;
            idMap[r.id] = newId;
            relsOut += r.raw.replace(/\bId="[^"]+"/, `Id="${newId}"`);

            if (/\/chart$/.test(r.type) && r.target) {
                const cPath = resolveTarget('ppt/slides/', r.target);       // ppt/charts/chart1.xml
                const cFile = genZip.file(cPath);
                if (!cFile) throw new Error(`Gráfico não encontrado: ${cPath}`);
                tpl.file(cPath, await cFile.async('string'));
                chartTypes.add(`/${cPath}`);

                const cRelPath = cPath.replace(/charts\/([^/]+)$/, 'charts/_rels/$1.rels');
                const cRel = genZip.file(cRelPath);
                if (cRel) {
                    const cRelXml = await cRel.async('string');
                    tpl.file(cRelPath, cRelXml);
                    for (const er of relTargetsOf(cRelXml)) {
                        if (!er.target || er.mode === 'External') continue;
                        const ePath = resolveTarget('ppt/charts/', er.target);
                        const eFile = genZip.file(ePath);
                        if (eFile) {
                            tpl.file(ePath, await eFile.async('uint8array'));
                            if (/\.xlsx$/i.test(ePath)) needXlsx = true;
                        }
                    }
                }
            }
        }

        let body = shiftIds(extractBody(gSlide));
        body = body.replace(/\b(r:(?:id|embed|link))="(rId\d+)"/g,
            (m, attr, id) => (idMap[id] ? `${attr}="${idMap[id]}"` : m));

        const cream = i === 0;
        let xml = cream ? baseCream : baseWhite;
        xml = fillTitleBar(xml, spec.title);
        xml = xml.replace('</p:spTree>', body + '</p:spTree>');

        const fileN = 100 + i;
        tpl.file(slidePath(fileN), xml);

        let rels = cream ? baseRelsCream : baseRelsWhite;
        rels = rels.replace('</Relationships>', relsOut + '</Relationships>');
        tpl.file(slideRelsPath(fileN), rels);

        types = types.replace('</Types>',
            `<Override PartName="/ppt/slides/slide${fileN}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`);

        const rid = `rId${200 + i}`;
        presRels = presRels.replace('</Relationships>',
            `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${fileN}.xml"/></Relationships>`);
        newSlideIds.push(`<p:sldId id="${sldIdNext++}" r:id="${rid}"/>`);
    }

    // ---------- 5) tipos de conteúdo dos gráficos ----------
    chartTypes.forEach(p => {
        types = types.replace('</Types>',
            `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`);
    });
    if (needXlsx && !/Extension="xlsx"/.test(types)) {
        types = types.replace('<Default ',
            '<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/><Default ');
    }

    // ---------- 6) ordem final dos slides ----------
    const listM = pres.match(/<p:sldIdLst>([\s\S]*?)<\/p:sldIdLst>/);
    const kept = listM ? (listM[1].match(/<p:sldId\b[^>]*\/>/g) || []) : [];
    const ridOf = (tag) => (tag.match(/r:id="([^"]+)"/) || [])[1];
    const slideNumOfRid = (rid) => {
        const rel = relTargetsOf(presRels).find(r => r.id === rid);
        const mm = rel && rel.target.match(/slide(\d+)\.xml/);
        return mm ? parseInt(mm[1], 10) : 0;
    };
    const head = kept.filter(t => [1, 2, 3].includes(slideNumOfRid(ridOf(t))));
    const tail = kept.filter(t => slideNumOfRid(ridOf(t)) === TPL.end);
    pres = pres.replace(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/,
        `<p:sldIdLst>${head.join('')}${newSlideIds.join('')}${tail.join('')}</p:sldIdLst>`);

    tpl.file('ppt/presentation.xml', pres);
    tpl.file('ppt/_rels/presentation.xml.rels', presRels);
    tpl.file('[Content_Types].xml', types);

    // ---------- 7) propriedades do documento ----------
    const total = head.length + newSlideIds.length + tail.length;
    const appF = tpl.file('docProps/app.xml');
    if (appF) {
        let app = await appF.async('string');
        app = app
            .replace(/<Slides>\d+<\/Slides>/, `<Slides>${total}</Slides>`)
            .replace(/<HeadingPairs>[\s\S]*?<\/HeadingPairs>/, '')
            .replace(/<TitlesOfParts>[\s\S]*?<\/TitlesOfParts>/, '');
        tpl.file('docProps/app.xml', app);
    }
    const coreF = tpl.file('docProps/core.xml');
    if (coreF && o.meta) {
        let core = await coreF.async('string');
        if (o.meta.title) core = core.replace(/<dc:title>[\s\S]*?<\/dc:title>|<dc:title\/>/, `<dc:title>${xmlEsc(o.meta.title)}</dc:title>`);
        if (o.meta.author) core = core.replace(/<dc:creator>[\s\S]*?<\/dc:creator>|<dc:creator\/>/, `<dc:creator>${xmlEsc(o.meta.author)}</dc:creator>`);
        tpl.file('docProps/core.xml', core);
    }

    await pruneMedia(tpl);

    // Reempacota sem entradas de "pasta" (alguns serviços em nuvem recusam) e com
    // o [Content_Types].xml primeiro, como o PowerPoint grava
    const out = new JSZip();
    const names = Object.keys(tpl.files).filter(n => !tpl.files[n].dir);
    names.sort((a, b) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : 0));
    for (const n of names) {
        out.file(n, await tpl.files[n].async('uint8array'), { createFolders: false, binary: true });
    }

    return out.generateAsync({
        type: 'arraybuffer',
        compression: 'DEFLATE',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    });
}

// Baixa o modelo (fica em cache durante a sessão)
let _tplCache = null;
export async function fetchTemplate(url = TEMPLATE_URL) {
    if (_tplCache) return _tplCache;
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Modelo não encontrado (${res.status}).`);
    _tplCache = await res.arrayBuffer();
    return _tplCache;
}
