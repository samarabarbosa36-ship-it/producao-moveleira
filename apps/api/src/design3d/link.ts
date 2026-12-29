import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import * as http from 'node:http';
import * as https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { gunzipSync, inflateSync, brotliDecompressSync } from 'node:zlib';

/**
 * Lê a página de um produto na internet (nome, foto e preço que a loja publica). O endereço vem de uma pessoa: por isso o servidor
 * só abre página pública. Endereço da rede da fábrica, do próprio servidor ou de máquina de nuvem é recusado, também depois de um redirecionamento.
 */
export class LinkRuim extends Error {}
class LojaFechou extends LinkRuim {}
const fechados = new BlockList();
for (const [r, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) fechados.addSubnet(r, n, 'ipv4');
const publicos6 = new BlockList();
publicos6.addSubnet('2000::', 3, 'ipv6');
for (const [r, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]] as const) fechados.addSubnet(r, n, 'ipv6'); // túneis que levam a um endereço v4
/** O endereço é da internet aberta? */
export function ipPublico(ip: string): boolean {
  const t = isIP(ip);
  return t === 4 ? !fechados.check(ip, 'ipv4') : t === 6 ? publicos6.check(ip, 'ipv6') && !fechados.check(ip, 'ipv6') : false;
}
/** A conferência é feita no endereço usado na conexão: o nome não pode trocar de endereço entre a conferência e o acesso. */
const buscaNome: LookupFunction = (host, opt, cb) => {
  dnsLookup(host, { ...opt, all: true }, (e, l) => {
    const lista = l as LookupAddress[];
    if (e) return cb(e, '', 4);
    if (!lista.length || lista.some((x) => !ipPublico(x.address))) return cb(new LinkRuim('Esse endereço não é de uma página da internet.'), '', 4);
    if ((opt as { all?: boolean }).all) return (cb as unknown as (e: null, l: LookupAddress[]) => void)(null, lista);
    cb(null, lista[0].address, lista[0].family);
  });
};
export function conferirUrl(v: string): URL {
  let u: URL;
  try { u = new URL(v); } catch { throw new LinkRuim('Cole o endereço completo da página, começando com https://'); }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || (u.port && !['80', '443'].includes(u.port))) throw new LinkRuim('Cole o endereço completo da página, começando com https://');
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(h) ? !ipPublico(h) : !h.includes('.') || /\.(local|localhost|internal|lan|home)\.?$/i.test(h)) throw new LinkRuim('Esse endereço não é de uma página da internet.');
  return u;
}
type Resp = { tipo: string; corpo: Buffer; url: string };
async function baixar(v: string, max: number, aceita: string, corta = false, prazo = Date.now() + 15_000): Promise<Resp> {
  let u = conferirUrl(v);
  for (let i = 0; i < 5; i++) {
    const r = await new Promise<Resp | { vai: string }>((ok, ruim) => {
      const req = (u.protocol === 'https:' ? https : http).get(u, { lookup: buscaNome, agent: false, headers: { 'user-agent': 'Mozilla/5.0 (compatible; LeitorDeProduto/1.0)', accept: aceita, 'accept-language': 'pt-BR,pt;q=0.9', 'accept-encoding': 'gzip, deflate, br' } }, (res) => {
        const st = res.statusCode ?? 0;
        if (st >= 300 && st < 400 && res.headers.location) { res.destroy(); try { ok({ vai: new URL(res.headers.location, u).href }); } catch { ruim(new LinkRuim('A loja mandou para um endereço que não abre.')); } return; }
        if (st !== 200) { res.destroy(); ruim(st === 404 ? new LinkRuim('Essa página não existe mais na loja.') : new LojaFechou('Essa loja não deixa o sistema ler a página. Escreva o nome e cole a foto com Ctrl+V.')); return; }
        const partes: Buffer[] = []; let n = 0, fim = false;
        const pronto = () => {
          if (fim) return;
          fim = true;
          let corpo = Buffer.concat(partes);
          const e = res.headers['content-encoding'], o = { maxOutputLength: 12_000_000 };
          try { corpo = e === 'gzip' ? gunzipSync(corpo, o) : e === 'deflate' ? inflateSync(corpo, o) : e === 'br' ? brotliDecompressSync(corpo, o) : corpo; } catch { ruim(new LinkRuim('A página veio com defeito.')); return; }
          ok({ tipo: String(res.headers['content-type'] ?? ''), corpo, url: u.href });
        };
        res.on('data', (b: Buffer) => { n += b.length; if (n <= max) { partes.push(b); return; } if (corta && !res.headers['content-encoding']) { pronto(); res.destroy(); return; } fim = true; res.destroy(); ruim(new LinkRuim('A página é grande demais.')); });
        res.on('end', pronto);
        res.on('error', (e) => { if (!fim) ruim(e); });
      });
      const t = setTimeout(() => req.destroy(new LinkRuim('A loja demorou demais para responder.')), Math.max(1, prazo - Date.now()));
      req.on('error', ruim); req.on('close', () => clearTimeout(t));
    });
    if ('corpo' in r) return r;
    u = conferirUrl(r.vai);
  }
  throw new LinkRuim('A loja não abriu a página.');
}

const ent: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const limpa = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (t, c: string) => { const n = c[0] === '#' ? (/^#x/i.test(c) ? parseInt(c.slice(2), 16) : Number(c.slice(1))) : 0; return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ent[c.toLowerCase()] ?? t; }).replace(/\s+/g, ' ').trim();
/** "1.234,56", "1234.56" e 1234.56 valem; o que não for preço vira null. */
export function preco(v: unknown): number | null {
  let t = String(v ?? '').replace(/[^\d.,]/g, '');
  if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ''); else t = t.replace(/,/g, '');
  const n = Number(t);
  return t && Number.isFinite(n) && n > 0 && n < 1e6 ? Math.round(n * 100) / 100 : null;
}
/** O que a loja publica na página: primeiro os dados de produto (schema.org), depois as etiquetas de compartilhar. */
export function lerPagina(html: string, base: string): { nome: string; foto: string | null; preco: number | null } {
  const metas = new Map<string, string>();
  for (const [t] of html.matchAll(/<meta\b[^>]{1,3000}>/gi)) {
    const a = (k: string) => { const m = new RegExp(`\\b${k}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(t); return m ? limpa(m[2] ?? m[3]) : ''; };
    const k = (a('property') || a('name') || a('itemprop')).toLowerCase(), c = a('content');
    if (k && c && !metas.has(k)) metas.set(k, c);
  }
  const acha = (x: any, nivel = 0): any => {
    if (!x || typeof x !== 'object' || nivel > 6) return null;
    if (Array.isArray(x)) { for (const y of x.slice(0, 200)) { const r = acha(y, nivel + 1); if (r) return r; } return null; }
    if ([x['@type']].flat().some((y) => y === 'Product' || y === 'ProductGroup')) return x;
    return acha(x['@graph'], nivel + 1) ?? acha(x.mainEntity, nivel + 1);
  };
  let p: any = null;
  for (const [, j] of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { p = acha(JSON.parse(j.trim())); } catch { /* bloco com defeito: tenta o próximo */ } if (p) break; }
  const img = (x: any): string => (typeof x === 'string' ? x : Array.isArray(x) ? img(x[0]) : typeof x?.url === 'string' ? x.url : typeof x?.contentUrl === 'string' ? x.contentUrl : '');
  const of = [p?.offers].flat()[0], titulo = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? '';
  const f = limpa(img(p?.image)) || metas.get('og:image:secure_url') || metas.get('og:image') || metas.get('twitter:image') || '';
  let foto: string | null = null;
  try { foto = f ? new URL(f, base).href : null; } catch { /* sem foto */ }
  return {
    nome: (limpa(typeof p?.name === 'string' ? p.name : '') || metas.get('og:title') || limpa(titulo)).slice(0, 160), foto,
    preco: preco(of?.price ?? of?.lowPrice ?? [of?.priceSpecification].flat()[0]?.price) ?? preco(metas.get('product:price:amount') ?? metas.get('og:price:amount') ?? metas.get('price')),
  };
}
/** Nome do produto escrito no próprio endereço ("/puxador-alca-128mm-preto/p/MLB1"): o pedaço com mais palavras. */
export function nomeDoLink(v: string): string {
  let l: string[];
  try { l = new URL(v).pathname.split('/').map((x) => decodeURIComponent(x)); } catch { return ''; }
  const limpo = l.map((x) => x.replace(/\.\w{2,5}$/, '').replace(/^ML[A-Z]-?\d+-?/i, '').replace(/[-_](JM|p|\d{6,})$/i, '').replace(/[-_+\s]+/g, ' ').trim());
  const n = limpo.map((x) => ({ x, q: (x.match(/\p{L}{3,}/gu) ?? []).length })).sort((a, b) => b.q - a.q)[0];
  return n && n.q >= 2 ? (n.x[0].toUpperCase() + n.x.slice(1)).slice(0, 160) : '';
}
/** A loja respondeu com uma página de bloqueio ("Mercado Libre", "Just a moment"), e não com o produto. */
export function bloqueada(d: { nome: string; foto: string | null; preco: number | null }, base: string): boolean {
  if (d.preco != null) return false;
  const so = (s: string) => s.normalize('NFD').replace(/[^a-z0-9]/gi, '').toLowerCase(), n = so(d.nome), loja = so(new URL(base).hostname.replace(/^www\./, '').split('.')[0]);
  return !n || n === loja || /^mercadoli[bv]re/.test(n) || /^(justamoment|attentionrequired|accessdenied|acessonegado|robotcheck|captcha|securitycheck|verificacao|ummomento|pardonourinterruption)/i.test(n);
}
type Lido = { nome: string; preco: number | null; loja: string; link: string; foto: Buffer | null; /** A loja não deixou ler: só veio o nome que está no endereço. */ bloqueou?: boolean };
export async function lerLink(v: string): Promise<Lido> {
  const doLink = (): Lido | null => { const nome = nomeDoLink(v); return nome ? { nome, preco: null, loja: new URL(v).hostname.replace(/^www\./, ''), link: v.slice(0, 1000), foto: null, bloqueou: true } : null; };
  let r: Resp;
  try { r = await baixar(v, 4_000_000, 'text/html,application/xhtml+xml', true); } catch (e) { const q = e instanceof LojaFechou && doLink(); if (q) return q; throw e; }
  if (!/html/i.test(r.tipo)) throw new LinkRuim('Esse endereço não é uma página. Abra o produto na loja e copie o endereço de lá.');
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(r.tipo)?.[1] ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(r.corpo.toString('latin1', 0, 3000))?.[1] ?? 'utf-8';
  let html: string;
  try { html = new TextDecoder(charset).decode(r.corpo); } catch { html = r.corpo.toString('utf8'); }
  const d = lerPagina(html, r.url);
  if (bloqueada(d, r.url)) { const q = doLink(); if (q) return q; throw new LinkRuim('Essa loja não deixa o sistema ler a página. Escreva o nome e cole a foto com Ctrl+V.'); }
  if (!d.nome && !d.foto) throw new LinkRuim('Não achei o produto nessa página.');
  // Sem a foto ainda vale: a pessoa cola a foto à mão.
  const foto = d.foto ? await baixar(d.foto, 5_000_000, 'image/jpeg,image/png,image/webp').then((x) => x.corpo, () => null) : null;
  return { nome: d.nome, preco: d.preco, loja: new URL(r.url).hostname.replace(/^www\./, ''), link: r.url.slice(0, 1000), foto };
}
