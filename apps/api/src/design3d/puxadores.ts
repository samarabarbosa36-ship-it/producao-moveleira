/** Puxadores do Projeto 3D: modelos, limites e o lugar deles na frente. Sem banco e sem tela: o servidor e o navegador usam o mesmo arquivo. */

export type ModeloPux = 'barra' | 'chato' | 'alca' | 'perfil' | 'botao' | 'concha';
export type CorPux = 'preto' | 'inox' | 'cromado' | 'dourado' | 'champanhe' | 'cobre' | 'grafite' | 'branco';
/**
 * Medidas em mm. comp = comprimento total (no botão, o diâmetro); furos = distância entre os dois furos; esp = grossura; sai = quanto sai da porta.
 * inteiro = perfil que acompanha a porta de ponta a ponta. prod = produto do Estoque (de lá vem o preço); un = unidade dele.
 */
export type Puxador3D = {
  id: string; nome: string; modelo: ModeloPux; cor: CorPux; comp: number; furos: number; esp: number; sai: number; inteiro?: boolean;
  prod?: string; un?: string; link?: string; /** Versão da foto. */ foto?: string; /** Saiu da biblioteca, mas algum projeto ainda usa. */ fora?: boolean;
};
export const MODELOS_PUX: Record<ModeloPux, { nome: string; comp: number; furos: number; esp: number; sai: number }> = {
  barra: { nome: 'Barra redonda', comp: 192, furos: 128, esp: 12, sai: 35 },
  chato: { nome: 'Barra chata', comp: 200, furos: 160, esp: 10, sai: 32 },
  alca: { nome: 'Alça', comp: 138, furos: 128, esp: 10, sai: 28 },
  perfil: { nome: 'Perfil', comp: 200, furos: 0, esp: 3, sai: 22 },
  botao: { nome: 'Botão', comp: 30, furos: 0, esp: 14, sai: 26 },
  concha: { nome: 'Concha', comp: 96, furos: 64, esp: 2, sai: 24 },
};
export const CORES_PUX: Record<CorPux, { nome: string; cor: string; metal: number; fosco: number }> = {
  preto: { nome: 'Preto fosco', cor: '#1f1f21', metal: 0.2, fosco: 0.6 }, inox: { nome: 'Inox escovado', cor: '#a9abad', metal: 0.55, fosco: 0.38 },
  cromado: { nome: 'Cromado', cor: '#d4d8dc', metal: 0.7, fosco: 0.14 }, dourado: { nome: 'Dourado', cor: '#c9a04b', metal: 0.6, fosco: 0.28 },
  champanhe: { nome: 'Champanhe', cor: '#cdb796', metal: 0.5, fosco: 0.34 }, cobre: { nome: 'Cobre / rosê', cor: '#b9775a', metal: 0.6, fosco: 0.3 },
  grafite: { nome: 'Grafite', cor: '#55585c', metal: 0.45, fosco: 0.42 }, branco: { nome: 'Branco', cor: '#efeeea', metal: 0, fosco: 0.5 },
};
/** Onde os puxadores ficam: distância do lado que abre e da ponta da porta, em pé ou deitado, e a altura na frente da gaveta. */
export type LugarPux = { borda: number; ponta: number; portas: 'pe' | 'deitado'; gavetas: 'topo' | 'meio' };
export const LUGAR_PUX: LugarPux = { borda: 40, ponta: 60, portas: 'pe', gavetas: 'topo' };
/** Sem puxador (toque, cava ou perfil da própria porta). */
export const SEM_PUX = 'sem';

const texto = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown, min: number, max: number, d: number) => { const x = Number(v); return v != null && v !== '' && Number.isFinite(x) ? Math.max(min, Math.min(max, Math.round(x * 10) / 10)) : d; };
export const linkBom = (v: unknown) => { const t = texto(v, 1000); return /^https?:\/\/[^\s"'<>]+$/i.test(t) ? t : ''; };

export function limparPuxador(v: any): Puxador3D {
  const modelo = (Object.hasOwn(MODELOS_PUX, String(v?.modelo)) ? v.modelo : 'barra') as ModeloPux, b = MODELOS_PUX[modelo], comp = num(v?.comp, 10, 3000, b.comp);
  return {
    id: texto(v?.id, 40).replace(/[^A-Za-z0-9-]/g, ''), nome: texto(v?.nome, 100), modelo, cor: (Object.hasOwn(CORES_PUX, String(v?.cor)) ? v.cor : 'preto') as CorPux,
    comp, furos: Math.min(comp, num(v?.furos, 0, 3000, b.furos)), esp: num(v?.esp, 1, 60, b.esp), sai: num(v?.sai, 5, 80, b.sai),
    ...(modelo === 'perfil' && v?.inteiro ? { inteiro: true } : {}), ...(texto(v?.prod, 60) ? { prod: texto(v.prod, 60) } : {}), ...(texto(v?.un, 10) ? { un: texto(v.un, 10) } : {}),
    ...(linkBom(v?.link) ? { link: linkBom(v.link) } : {}), ...(/^\d{1,16}$/.test(v?.foto ?? '') ? { foto: v.foto as string } : {}),
  };
}
/** Modelos que já vêm no sistema, para desenhar mesmo sem cadastro. Sem produto, não entram na lista do que pedir. */
export const PUX_SISTEMA: Puxador3D[] = (Object.keys(MODELOS_PUX) as ModeloPux[]).map((modelo) => limparPuxador({ id: `sis-${modelo}`, nome: `${MODELOS_PUX[modelo].nome}${modelo === 'perfil' ? ' de ponta a ponta' : ''}`, modelo, cor: 'preto', inteiro: modelo === 'perfil' }));
/** Tamanhos comuns de cada modelo: distância entre os furos (no botão, o diâmetro; no perfil, 0 = de ponta a ponta). */
export const TAMANHOS_PUX: Record<ModeloPux, number[]> = { barra: [96, 128, 160, 192, 256, 320, 480], chato: [96, 128, 160, 192, 256, 320, 480], alca: [96, 128, 160, 192, 256, 320], perfil: [0, 200, 300, 500], botao: [25, 30, 35, 45], concha: [64, 96, 128] };
export const idPux = (modelo: ModeloPux, cor: CorPux, tam: number) => `sis-${modelo}-${cor}-${tam}`;
/** Puxador montado só pela escolha de tipo, cor e tamanho, sem cadastro: tudo está no código dele. */
export function puxDoId(id: string | undefined): Puxador3D | undefined {
  const [, modelo, cor, t] = /^sis-([a-z]+)-([a-z]+)-(\d{1,4})$/.exec(id ?? '') ?? [];
  if (!Object.hasOwn(MODELOS_PUX, modelo ?? '') || !Object.hasOwn(CORES_PUX, cor ?? '')) return undefined;
  const k = modelo as ModeloPux, tam = Number(t), solto = k === 'botao' || k === 'perfil', comp = solto ? tam || 200 : tam + (k === 'alca' ? 10 : k === 'concha' ? 32 : 40);
  return limparPuxador({ id, modelo: k, cor, comp, furos: solto ? 0 : tam, inteiro: k === 'perfil' && !tam, nome: `${MODELOS_PUX[k].nome}${k === 'perfil' && !tam ? ' de ponta a ponta' : ` ${tam} mm`} ${CORES_PUX[cor as CorPux].nome.toLowerCase()}` });
}
export const limparLugarPux = (v: any): LugarPux => ({
  borda: num(v?.borda, 10, 300, LUGAR_PUX.borda), ponta: num(v?.ponta, 10, 1500, LUGAR_PUX.ponta), portas: v?.portas === 'deitado' ? 'deitado' : 'pe', gavetas: v?.gavetas === 'meio' ? 'meio' : 'topo',
});

/** Tamanho do puxador nesta frente e o meio dele, a partir do canto de baixo, à esquerda, de quem olha a frente. l, a = largura e altura dela. */
export type Pousado = { u: number; v: number; comp: number; deitado: boolean; /** Perfil preso na borda de baixo. */ embaixo?: boolean };
export function pousarPux(x: Puxador3D, f: { l: number; a: number; /** Lado da dobradiça; g = gaveta. */ abre: 'e' | 'd' | 'g'; /** Altura do pé da frente até o chão. */ chao: number }, q: LugarPux = LUGAR_PUX): Pousado {
  const alto = f.chao > 1000; // aéreo: a mão vem de baixo
  if (x.modelo === 'perfil') return { u: f.l / 2, v: alto && f.abre !== 'g' ? 0 : f.a, comp: x.inteiro ? f.l : Math.min(x.comp, f.l), deitado: true, ...(alto && f.abre !== 'g' ? { embaixo: true } : {}) };
  const roda = x.modelo === 'botao', deitado = f.abre === 'g' || x.modelo === 'concha' || q.portas === 'deitado', meia = (roda || !deitado ? x.comp : x.modelo === 'concha' ? x.comp / 2 : x.esp) / 2;
  const cabe = (v: number, min: number, max: number) => (min > max ? (min + max) / 2 : Math.max(min, Math.min(max, v)));
  if (f.abre === 'g') return { u: f.l / 2, v: q.gavetas === 'meio' ? f.a / 2 : cabe(f.a - q.borda, f.a / 2, f.a - meia), comp: x.comp, deitado: true };
  const lado = deitado && !roda ? x.comp / 2 : (roda ? x.comp : x.esp) / 2, u0 = Math.max(q.borda, lado + 5), u = cabe(u0, lado, f.l - lado);
  // Porta alta que começa perto do chão (torre): na altura da mão, a 1 metro do chão.
  const v = alto ? q.ponta + meia : f.a > 1300 ? 1000 - f.chao : f.a - q.ponta - meia;
  return { u: f.abre === 'e' ? f.l - u : u, v: cabe(v, meia, f.a - meia), comp: x.comp, deitado };
}

/** Tira do nome (ou do título da loja) o modelo, a medida e a cor. Só preenche o que está escrito. */
export function adivinharPux(nome: string): Partial<Puxador3D> {
  const s = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const acha = <T,>(l: [RegExp, T][]) => l.find(([r]) => r.test(s))?.[1];
  const modelo = acha<ModeloPux>([[/concha/, 'concha'], [/perfil|\baba\b|\bgola\b/, 'perfil'], [/bot[ao]o|\bponto\b|\bbola\b|borboleta|macaneta/, 'botao'], [/\balca/, 'alca'], [/chat[oa]|quadrad|reto\b/, 'chato'], [/barra|tubular|redond/, 'barra']]);
  const cor = acha<CorPux>([[/champ/, 'champanhe'], [/dourad|ouro|gold|latao/, 'dourado'], [/rose|cobre/, 'cobre'], [/grafite|onix|titanio/, 'grafite'], [/pret|black/, 'preto'], [/cromad|polido/, 'cromado'], [/inox|escovad|niquel|prata|aluminio|acetinad/, 'inox'], [/branc/, 'branco']]);
  const m = [...s.matchAll(/(\d{1,4}(?:[.,]\d+)?)\s*(mm|cm|m)\b/g)].map((x) => Number(x[1].replace(',', '.')) * ({ mm: 1, cm: 10, m: 1000 } as Record<string, number>)[x[2]]).filter((v) => v >= 15 && v <= 3000);
  // Puxador de loja costuma dizer só a distância entre os furos (96, 128, 160 mm...).
  const v = m.length ? Math.max(...m) : undefined, furos = v && [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 448, 480, 512].includes(v) ? v : undefined;
  return { ...(modelo ? { modelo } : {}), ...(cor ? { cor } : {}), ...(furos && modelo !== 'perfil' && modelo !== 'botao' ? { furos, comp: modelo === 'alca' ? furos + 10 : furos + 40 } : v ? { comp: v } : {}) };
}
