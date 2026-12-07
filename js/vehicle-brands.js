// ============================================================
// SSOT - NOME E LOGO DA MARCA DOS VEÍCULOS (v1.0)
// Mesmo reconhecimento do webapp: a marca é detectada pelo campo "marca"
// ou pelo nome/modelo (ex.: "Mobi Like" → Fiat) e o logo vem do Simple Icons.
// Se o logo não carregar, aparece o ícone de carro.
// ============================================================

export const BRANDS_INFO = {
    fiat:       { label: 'Fiat',          slug: 'fiat',       words: ['fiat'] },
    volkswagen: { label: 'Volkswagen',    slug: 'volkswagen', words: ['volkswagen', 'vw'] },
    chevrolet:  { label: 'Chevrolet',     slug: 'chevrolet',  words: ['chevrolet', 'gm', 'chevy'] },
    ford:       { label: 'Ford',          slug: 'ford',       words: ['ford'] },
    renault:    { label: 'Renault',       slug: 'renault',    words: ['renault'] },
    citroen:    { label: 'Citroën',       slug: 'citroen',    words: ['citroen'] },
    peugeot:    { label: 'Peugeot',       slug: 'peugeot',    words: ['peugeot'] },
    toyota:     { label: 'Toyota',        slug: 'toyota',     words: ['toyota'] },
    honda:      { label: 'Honda',         slug: 'honda',      words: ['honda'] },
    hyundai:    { label: 'Hyundai',       slug: 'hyundai',    words: ['hyundai'] },
    nissan:     { label: 'Nissan',        slug: 'nissan',     words: ['nissan'] },
    jeep:       { label: 'Jeep',          slug: 'jeep',       words: ['jeep'] },
    mitsubishi: { label: 'Mitsubishi',    slug: 'mitsubishi', words: ['mitsubishi'] },
    kia:        { label: 'Kia',           slug: 'kia',        words: ['kia'] },
    mercedes:   { label: 'Mercedes-Benz', slug: 'mercedes',   words: ['mercedes', 'mercedes benz', 'mb'] },
    bmw:        { label: 'BMW',           slug: 'bmw',        words: ['bmw'] },
    audi:       { label: 'Audi',          slug: 'audi',       words: ['audi'] },
    volvo:      { label: 'Volvo',         slug: 'volvo',      words: ['volvo'] },
    scania:     { label: 'Scania',        slug: 'scania',     words: ['scania'] },
    iveco:      { label: 'Iveco',         slug: 'iveco',      words: ['iveco'] },
    yamaha:     { label: 'Yamaha',        slug: 'yamaha',     words: ['yamaha'] },
    suzuki:     { label: 'Suzuki',        slug: 'suzuki',     words: ['suzuki'] },
    byd:        { label: 'BYD',           slug: 'byd',        words: ['byd'] },
    chery:      { label: 'Chery',         slug: 'chery',      words: ['chery', 'caoa chery'] }
};

// Modelos mais comuns no Brasil: o nome do veículo pode vir só com o modelo (ex.: "Mobi Like")
const BRAND_MODELS = {
    fiat: 'mobi,uno,palio,siena,grand siena,strada,toro,argo,cronos,fiorino,doblo,ducato,pulse,fastback,idea,punto,linea,bravo,stilo,tempra,tipo,marea,freemont,scudo,titano,fullback,elba,premio,oggi,500,147,panorama',
    volkswagen: 'gol,polo,virtus,saveiro,voyage,fox,space fox,spacefox,crossfox,cross fox,nivus,t cross,tcross,taos,taigo,tiguan,amarok,jetta,passat,golf,parati,santana,kombi,fusca,brasilia,variant,touareg,constellation,delivery,worker,quantum,logus,pointer,apollo',
    chevrolet: 'onix,prisma,celta,corsa,classic,cobalt,spin,tracker,s10,montana,cruze,equinox,trailblazer,astra,vectra,zafira,meriva,agile,captiva,camaro,blazer,silverado,kadett,monza,opala,chevette,omega,d20,a20,c10,joy,sonic,bolt',
    ford: 'ka,fiesta,focus,ecosport,ranger,fusion,edge,courier,escort,f250,f 250,f1000,f 1000,f4000,f 4000,transit,territory,maverick,bronco,mustang,belina,corcel,del rey,pampa,cargo,verona,galaxie',
    renault: 'kwid,sandero,logan,duster,oroch,captur,clio,megane,fluence,master,kangoo,symbol,scenic,stepway,twingo,zoe,boreal,kardian,trafic',
    citroen: 'xsara,picasso,xsara picasso,c3,c4,c5,aircross,c3 aircross,berlingo,jumper,jumpy,basalt,ds3,ds4,ds5,cactus,c4 cactus,c4 lounge,c elysee,ax,zx,saxo',
    peugeot: '206,207,208,307,308,408,2008,3008,5008,partner,expert,boxer,106,205,306,405,406,504,hoggar,rcz',
    toyota: 'corolla,hilux,etios,yaris,rav4,rav 4,sw4,camry,prius,bandeirante,land cruiser,fielder,corolla cross,hiace',
    honda: 'civic,fit,city,hr v,hrv,cr v,crv,accord,wr v,wrv,biz,cg,cb,pop,xre,pcx,elite,nxr,bros,titan,cbr,nc 750,sh,adv',
    hyundai: 'hb20,hb20s,hb20x,creta,tucson,ix35,i30,azera,elantra,santa fe,hr,veloster,sonata,kona,hd78',
    nissan: 'kicks,versa,march,sentra,frontier,tiida,livina,note,leaf,grand livina',
    jeep: 'renegade,compass,commander,wrangler,cherokee,gladiator,grand cherokee',
    mitsubishi: 'l200,l 200,triton,pajero,outlander,asx,eclipse cross,lancer,hpe',
    kia: 'sportage,sorento,cerato,picanto,soul,bongo,carnival,stonic,seltos,k2500,optima,rio',
    mercedes: 'sprinter,actros,atego,accelo,axor,1620,1113,1313,classe a,classe c,classe e,classe s',
    bmw: 'x1,x3,x5,320i,118i',
    audi: 'a3,a4,a5,q3,q5,q7',
    volvo: 'fh,fm,xc60,xc90,s60,vm',
    iveco: 'daily,stralis,tector,eurocargo,hi way',
    yamaha: 'fazer,factor,ybr,lander,tenere,xtz,nmax,crosser',
    suzuki: 'intruder,gsx,burgman,v strom,yes'
};

const norm = (t) => String(t == null ? '' : t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const tokenize = (t) => norm(t).replace(/[^a-z0-9]+/g, ' ').trim();

const BRAND_WORD_MAP = new Map();   // palavra da marca → chave
const MODEL_MAP = new Map();        // modelo → chave
Object.entries(BRANDS_INFO).forEach(([k, b]) => b.words.forEach(w => BRAND_WORD_MAP.set(tokenize(w), k)));
Object.entries(BRAND_MODELS).forEach(([k, list]) => list.split(',').forEach(m => {
    const t = tokenize(m);
    if (t && !MODEL_MAP.has(t)) MODEL_MAP.set(t, k);
}));

// Reconhece a marca pelo campo "marca" e/ou pelo nome. Retorna a chave (ex.: 'fiat') ou ''.
export function detectBrand(v) {
    const toks = tokenize(`${v?.marca || ''} ${v?.nome || ''}`).split(' ').filter(Boolean);

    // 1) a marca aparece escrita no nome
    for (let i = 0; i < toks.length; i++) {
        const two = (toks[i] + ' ' + (toks[i + 1] || '')).trim();
        if (BRAND_WORD_MAP.has(two)) return BRAND_WORD_MAP.get(two);
        if (BRAND_WORD_MAP.has(toks[i])) return BRAND_WORD_MAP.get(toks[i]);
    }
    // 2) só o modelo (ex.: "Mobi Like" → Fiat), lendo da esquerda para a direita
    for (let i = 0; i < toks.length; i++) {
        for (let n = 3; n >= 1; n--) {
            const gram = toks.slice(i, i + n).join(' ');
            if (toks.length - i >= n && MODEL_MAP.has(gram)) return MODEL_MAP.get(gram);
        }
    }
    return '';
}

const CAR_ICON = '<svg class="si"><use href="#i-car"/></svg>';

// HTML do logo (ou o ícone de carro quando a marca não é reconhecida)
export function brandLogoHtml(key) {
    const b = BRANDS_INFO[key];
    if (!b) return CAR_ICON;
    const label = String(b.label).replace(/"/g, '&quot;');
    return `<img class="brand-logo" src="https://cdn.simpleicons.org/${b.slug}" alt="${label}" title="${label}" data-slug="${b.slug}" data-step="0" loading="lazy" referrerpolicy="no-referrer" decoding="async">`;
}

// Se o endereço do logo falhar, tenta outra fonte e depois mostra o ícone do carro
let _fallbackInstalled = false;
export function installBrandLogoFallback() {
    if (_fallbackInstalled || typeof document === 'undefined') return;
    _fallbackInstalled = true;
    document.addEventListener('error', (e) => {
        const img = e.target;
        if (!img || img.tagName !== 'IMG' || !img.classList.contains('brand-logo')) return;
        if (img.dataset.step === '0') {
            img.dataset.step = '1';
            img.src = `https://cdn.jsdelivr.net/npm/simple-icons@13/icons/${img.dataset.slug}.svg`;
        } else {
            const fb = document.createElement('span');
            fb.className = 'brand-fallback';
            fb.innerHTML = CAR_ICON;
            img.replaceWith(fb);
        }
    }, true);
}
installBrandLogoFallback();

// Nome do veículo exatamente como está cadastrado, só sem a placa que às vezes vem junto
// (ex.: "Mobi Like - ABC1234" → "Mobi Like"). Se só houver a placa, devolve a placa.
export function vehicleDisplayName(nome, placa) {
    const original = String(nome == null ? '' : nome).trim();
    const cleaned = original
        .replace(/\b[a-zA-Z]{3}-?\d[a-zA-Z0-9]\d{2}\b/g, ' ')
        .replace(/\(\s*\)/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s\-–|\/,()]+|[\s\-–|\/,()]+$/g, '')
        .trim();
    if (cleaned) return cleaned;
    return String(placa || original || 'Veículo').trim().toUpperCase();
}
