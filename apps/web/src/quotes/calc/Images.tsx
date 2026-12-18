import { useEffect, useRef, useState } from 'react';
import { api, getToken } from '../../api';
import { useAuth } from '../../auth';
import { useLoad } from '../../hooks';
import { ErrorBox } from '../../ui';
import { CalcAmb, MatPrice } from './calcModel';
import { View3D, View3DHandle } from './View3D';

export type QImg = { id: string; kind: '3d' | 'ia' };
export type AiInfo = { configured: boolean; model: string; keyEnd: string | null };

const urlCache = new Map<string, Promise<string | null>>();
/** Imagem guardada no orçamento como endereço local (a rota pede login, então não dá para usar o endereço direto). */
export function imgUrl(id: string) {
  if (!urlCache.has(id)) {
    urlCache.set(id, fetch(`/api/orcamentos/imagens/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
      .then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : null)).catch(() => null));
  }
  return urlCache.get(id)!;
}
export function useImgUrls(ids: string[]) {
  const [m, setM] = useState<Record<string, string>>({});
  const key = ids.join(',');
  useEffect(() => {
    let alive = true;
    Promise.all(ids.map(async (id) => [id, await imgUrl(id)] as const)).then((L) => {
      if (alive) setM(Object.fromEntries(L.filter(([, u]) => !!u) as [string, string][]));
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return m;
}

/** Foto do celular/câmera reduzida para no máximo 1600 px (JPEG), para não pesar no envio para a IA. */
async function shrink(f: File, max = 1600) {
  if (!f.type.startsWith('image/')) throw new Error('Escolha uma foto (JPG ou PNG).');
  const url = URL.createObjectURL(f);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Não consegui abrir a foto.')); i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Pedido em português para colar no app grátis do Gemini ou do ChatGPT, junto com a vista 3D (e a foto do ambiente). */
export function chatPrompt(matNames: string, pedido: string, foto: boolean) {
  return [
    'Transforme a primeira imagem (maquete 3D de móveis planejados) em uma foto realista de ambiente, como foto profissional de projeto de interiores.',
    'Mantenha EXATAMENTE os mesmos móveis: mesmos módulos, posições, proporções, número de portas, gavetas e prateleiras, e o mesmo ângulo da câmera. Não acrescente nem tire móveis.',
    foto ? 'A segunda imagem é a foto do ambiente real do cliente: coloque os móveis nesse ambiente, respeitando paredes, piso, luz e perspectiva.' : 'Crie em volta um ambiente moderno, limpo e bem iluminado (paredes, piso, luz natural suave).',
    matNames ? `Acabamentos em MDF: ${matNames}. Use as texturas da maquete como referência de cor e madeira.` : 'Use as texturas da maquete como referência de cor e madeira.',
    'Materiais realistas, sombras suaves, muitos detalhes. Sem texto, sem marca d\'água, sem pessoas.',
    pedido.trim() ? `Pedido do vendedor: ${pedido.trim()}` : '',
  ].filter(Boolean).join('\n');
}

function download(data: string, name: string) {
  const a = document.createElement('a');
  a.href = data;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Aba "Imagens" da calculadora: vista 3D dos módulos, foto realista pela IA (com a foto do ambiente, se tiver)
 * e as imagens que já vão no orçamento.
 */
export function ImagesTab({ quoteId, a, mats, matNames, imgs, setImgs, readOnly }: {
  quoteId: string; a: CalcAmb; mats: MatPrice[]; matNames: string; imgs: QImg[]; setImgs: (L: QImg[]) => void; readOnly?: boolean;
}) {
  const { can } = useAuth();
  const v3 = useRef<View3DHandle>(null);
  const ai = useLoad<AiInfo>(() => api.get('/orcamentos/ia/config'), []);
  const [foto, setFoto] = useState<string | null>(null);
  const [pedido, setPedido] = useState('');
  const [res, setRes] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const urls = useImgUrls(imgs.map((x) => x.id));

  async function keep(data: string, kind: '3d' | 'ia') {
    setBusy(kind === 'ia' ? 'keep-ia' : 'keep-3d');
    setErr(null);
    try {
      const r = await api.post<QImg>(`/orcamentos/${quoteId}/imagens`, { kind, data });
      setImgs([...imgs, r]);
      if (kind === 'ia') setRes(null);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(''); }
  }
  async function gerar() {
    const base = v3.current?.snapshot();
    if (!base) return;
    setBusy('ia');
    setErr(null);
    setRes(null);
    try {
      const r = await api.post<{ data: string }>('/orcamentos/ia/imagem', { base, foto, pedido, materiais: matNames });
      setRes(r.data);
    } catch (x) {
      const m = (x as Error).message;
      setErr(/quota|free.?tier|billing/i.test(m)
        ? 'O Google não liberou: a conta da chave está no plano grátis, que não gera imagem pela API. Ligue o faturamento no Google AI Studio (centavos por imagem) ou use o caminho “Grátis” ao lado.'
        : m);
    } finally { setBusy(''); }
  }

  return (
    <div className="calc-imgs">
      <View3D ref={v3} a={a} mats={mats} />
      {!readOnly && <div className="mdq-bt" style={{ margin: '8px 0' }}>
        <button disabled={!a.mods.length || !!busy} onClick={() => { const d = v3.current?.snapshot(); if (d) keep(d, '3d'); }}>{busy === 'keep-3d' ? 'Guardando…' : 'Guardar esta vista no orçamento'}</button>
      </div>}

      {!readOnly && (
        <section className="calc-ai">
          <h3>Foto realista por IA</h3>
          <p className="muted small">A IA usa a vista 3D acima (gire até o ângulo que quiser antes) e mantém os módulos e as medidas. Se tiver uma foto do ambiente do cliente, ela coloca os móveis nessa foto.</p>
          <div className="calc-ai-row">
            <div>
              <b className="mdq-lb">Foto do ambiente (opcional)</b>
              {foto ? <div className="calc-thumb"><img src={foto} alt="Foto do ambiente" /><button className="mini" onClick={() => setFoto(null)}>tirar</button></div>
                : <label className="btn small">Escolher foto<input type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { setFoto(await shrink(f)); } catch (x) { setErr((x as Error).message); } }} /></label>}
            </div>
            <label className="mdq-l" style={{ flex: 1 }}>O que mais a IA deve fazer (opcional)
              <textarea value={pedido} onChange={(e) => setPedido(e.target.value)} placeholder="Ex.: piso porcelanato claro, parede cinza, iluminação de fim de tarde, bancada de quartzo branco" />
            </label>
          </div>
          <div className="calc-ai-ways">
            <div className="calc-ai-way">
              <b>Automática (dentro do sistema)</b>
              <span className="muted small">Usa a IA do Google com a chave da empresa. Cobrada pelo Google, centavos por imagem.</span>
              {ai.data && !ai.data.configured
                ? <span className="calc-warn">Ainda não ligada. {can('board.setup') ? 'Cole a chave do Google em Configurações do orçamento › IA de imagem.' : 'Peça a um administrador para cadastrar a chave do Google.'}</span>
                : <button className="primary" disabled={!a.mods.length || !!busy} onClick={gerar}>{busy === 'ia' ? 'Gerando… (pode levar até 1 minuto)' : 'Gerar foto realista'}</button>}
            </div>
            <div className="calc-ai-way">
              <b>Grátis (no app do Gemini ou ChatGPT)</b>
              <span className="muted small">1) Clique em “Usar IA grátis”: baixa a vista 3D{foto ? ' e a foto do ambiente' : ''}, copia o pedido e abre o Gemini. 2) Lá, anexe {foto ? 'as imagens baixadas' : 'a imagem baixada'}, cole o pedido (Ctrl+V) e envie. 3) Baixe a foto que sair e clique em “Enviar foto pronta”.</span>
              <div className="mdq-bt">
                <button disabled={!a.mods.length} onClick={async () => {
                  const base = v3.current?.snapshot();
                  if (!base) return;
                  download(base, 'vista-3d.jpg');
                  if (foto) download(foto, 'foto-do-ambiente.jpg');
                  try { await navigator.clipboard.writeText(chatPrompt(matNames, pedido, !!foto)); setCopied(true); } catch { setCopied(false); setShowPrompt(true); }
                  window.open('https://gemini.google.com/app', '_blank', 'noopener');
                }}>Usar IA grátis</button>
                <label className="btn">{busy === 'keep-ia' ? 'Guardando…' : 'Enviar foto pronta'}<input type="file" accept="image/*" hidden disabled={!!busy} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { await keep(await shrink(f, 2048), 'ia'); } catch (x) { setErr((x as Error).message); } }} /></label>
                <button className="mini" onClick={() => setShowPrompt(!showPrompt)}>{showPrompt ? 'esconder pedido' : 'ver pedido'}</button>
              </div>
              {copied && <span className="small" style={{ color: 'var(--ok, #15803d)' }}>Pedido copiado. Cole no Gemini com Ctrl+V.</span>}
              {showPrompt && <textarea className="calc-prompt" readOnly value={chatPrompt(matNames, pedido, !!foto)} onFocus={(e) => e.target.select()} />}
            </div>
          </div>
          {res && (
            <div className="calc-ai-res">
              <img src={res} alt="Foto realista gerada pela IA" />
              <div className="mdq-bt">
                <button className="primary" disabled={!!busy} onClick={() => keep(res, 'ia')}>{busy === 'keep-ia' ? 'Guardando…' : 'Guardar no orçamento'}</button>
                <button disabled={!!busy} onClick={gerar}>Gerar outra</button>
                <button onClick={() => setRes(null)}>Descartar</button>
              </div>
            </div>
          )}
        </section>
      )}
      <ErrorBox error={err} />

      <h3 style={{ marginTop: 12 }}>Imagens deste ambiente no orçamento ({imgs.length})</h3>
      {!imgs.length && <p className="muted small">Nenhuma ainda. As imagens guardadas aparecem no fim da proposta e no PDF depois de clicar em “Usar no orçamento”.</p>}
      <div className="calc-gal">
        {imgs.map((x) => (
          <figure key={x.id}>
            {urls[x.id] ? <img src={urls[x.id]} alt="" /> : <div className="calc-gal-ph" />}
            <figcaption>{x.kind === 'ia' ? 'Foto IA' : 'Vista 3D'}{!readOnly && <button className="mini" onClick={() => setImgs(imgs.filter((y) => y.id !== x.id))}>tirar</button>}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

/** Configuração da IA de imagem (só administrador): chave do Google AI Studio e modelo. */
export function AiSettings() {
  const ai = useLoad<AiInfo>(() => api.get('/orcamentos/ia/config'), []);
  const [key, setKey] = useState('');
  const [model, setModel] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function save(b: Record<string, unknown>) {
    setErr(null); setMsg(null);
    try { ai.setData(await api.put<AiInfo>('/orcamentos/ia/config', b)); setKey(''); setMsg('Salvo.'); } catch (x) { setErr((x as Error).message); }
  }
  if (!ai.data) return <ErrorBox error={ai.error} />;
  return (
    <div>
      <p className="mdq-calc">
        Para a “Foto realista por IA” da calculadora. Crie a chave em aistudio.google.com (menu “Get API key”), com o faturamento ligado na conta do Google,
        e cole aqui. A chave fica guardada no servidor e não aparece mais na tela. {ai.data.configured ? <b>Chave cadastrada (termina em {ai.data.keyEnd}).</b> : <b>Nenhuma chave cadastrada.</b>}
      </p>
      <div className="mdq-nw">
        <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={ai.data.configured ? 'Colar nova chave para trocar' : 'Colar a chave do Google'} autoComplete="off" />
        <button className="primary" disabled={!key.trim()} onClick={() => save({ key })}>Salvar chave</button>
        {ai.data.configured && <button onClick={() => save({ removeKey: true })}>Remover</button>}
      </div>
      <label className="mdq-l" style={{ marginTop: 6 }}>Modelo de imagem do Google (deixe como está se não souber)
        <div className="mdq-nw">
          <input value={model ?? ai.data.model} onChange={(e) => setModel(e.target.value)} />
          <button disabled={model === null || model === ai.data.model} onClick={() => save({ model: model ?? '' })}>Salvar modelo</button>
        </div>
      </label>
      {msg && <p className="mdq-calc">{msg}</p>}
      <ErrorBox error={err} />
    </div>
  );
}
