import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Modal } from '../ui';

type PDoc = {
  id: string; title: string; kind: string; needsSignature: boolean; fileName: string; sizeBytes: number; sha256: string; createdAt: string;
  viewedAt: string | null; signedAt: string | null; signerName: string | null; signerDoc: string | null; signerIp: string | null; signerAgent: string | null; cancelledAt: string | null;
};
export type Admin = { token: string | null; since: string | null; seenAt: string | null; opts: { fotos: boolean; pagamentos: boolean }; phone: string | null; clientName: string | null; title: string; docs: PDoc[] };

const KIND: Record<string, string> = { CONTRATO: 'Contrato', PROJETO: 'Projeto executivo', OUTRO: 'Outro documento' };
const dt = (s: string) => new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const portalUrl = (token: string) => `${location.origin}/portal/${token}`;
const waLink = (phone: string | null, text: string) => {
  const d = (phone ?? '').replace(/\D/g, '');
  return d.length >= 10 ? `https://wa.me/${d.length <= 11 ? `55${d}` : d}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
};

/** Portal do cliente no cartão: link para mandar ao cliente, o que ele vê e documentos para assinar. */
export function CardPortal({ cardId }: { cardId: string }) {
  const { can } = useAuth();
  const manage = can('board.manage');
  const { data, error, reload } = useLoad<Admin>(() => api.get(`/portal/cartao/${cardId}`), [cardId]);
  const [d, setD] = useState<Admin | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [proof, setProof] = useState<PDoc | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (data) setD(data); }, [data]);

  async function run(p: Promise<Admin>) {
    setErr(null);
    try { setD(await p); } catch (x) { setErr((x as Error).message); }
  }
  if (!d) return <section><h3>Portal do cliente</h3><ErrorBox error={error} /></section>;
  const link = d.token ? portalUrl(d.token) : null;
  const msg = link ? `Olá${d.clientName ? `, ${d.clientName.split(' ')[0]}` : ''}! Acompanhe o seu projeto "${d.title}" por este link: ${link}` : '';
  const docs = d.docs.filter((x) => !x.cancelledAt);

  return (
    <section>
      <h3>Portal do cliente</h3>
      <ErrorBox error={err} />
      {!link ? (
        <>
          <p className="muted small">Um link (sem senha) para o cliente acompanhar as etapas, ver as datas e fotos da montagem, assinar documentos e abrir assistência.</p>
          {manage && <button className="small" onClick={() => run(api.post(`/portal/cartao/${cardId}/link`))}>Criar link do portal</button>}
        </>
      ) : (
        <>
          <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <input readOnly value={link} onFocus={(e) => e.target.select()} style={{ flex: 1, minWidth: 180 }} />
            <button className="small" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* sem área de transferência */ } }}>{copied ? 'Copiado' : 'Copiar'}</button>
            <a className="btn small" href={waLink(d.phone, msg)} target="_blank" rel="noopener noreferrer">Mandar no WhatsApp</a>
            <a className="small" href={link} target="_blank" rel="noopener noreferrer">ver como o cliente vê ›</a>
          </div>
          <p className="muted small" style={{ margin: '4px 0' }}>{d.seenAt ? `Cliente abriu pela última vez em ${dt(d.seenAt)}.` : 'O cliente ainda não abriu o link.'}</p>
          {manage && (
            <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <label className="small"><input type="checkbox" checked={d.opts.fotos} onChange={(e) => run(api.patch(`/portal/cartao/${cardId}/opcoes`, { fotos: e.target.checked }))} /> Mostrar fotos da entrega/montagem concluída</label>
              {can('board.values') && <label className="small"><input type="checkbox" checked={d.opts.pagamentos} onChange={(e) => run(api.patch(`/portal/cartao/${cardId}/opcoes`, { pagamentos: e.target.checked }))} /> Mostrar parcelas e pagamentos</label>}
              <button className="link small" onClick={() => { if (window.confirm('Gerar um link novo? O link antigo para de funcionar.')) run(api.post(`/portal/cartao/${cardId}/link`)); }}>gerar novo link</button>
              <button className="link danger-link small" onClick={() => { if (window.confirm('Desligar o portal? O cliente não consegue mais abrir o link.')) run(api.del(`/portal/cartao/${cardId}/link`)); }}>desligar</button>
            </div>
          )}
        </>
      )}
      <div style={{ marginTop: 8 }}>
        {docs.map((x) => (
          <div key={x.id} className="small row" style={{ gap: 6, alignItems: 'center', marginBottom: 4, flexWrap: 'wrap' }}>
            <span>📄 <button className="link" onClick={() => api.openFile(`/portal/cartao/${cardId}/documentos/${x.id}/arquivo`).catch((e) => setErr(e.message))}>{x.title}</button></span>
            {x.signedAt ? <button className="badge ok" style={{ border: 0, cursor: 'pointer' }} onClick={() => setProof(x)}>✍️ assinado por {x.signerName} em {dt(x.signedAt)}</button>
              : x.needsSignature ? <span className="badge warn">aguardando assinatura{x.viewedAt ? ' · cliente já abriu' : ''}</span>
              : <span className="badge">para o cliente ver</span>}
            {manage && !x.signedAt && <button className="link danger-link" onClick={() => { if (window.confirm('Tirar este documento do portal?')) run(api.del(`/portal/cartao/${cardId}/documentos/${x.id}`)); }}>tirar</button>}
          </div>
        ))}
        {manage && <button className="small" onClick={() => setAdding(true)}>+ Documento para o cliente {link ? '' : '(crie o link antes de mandar)'}</button>}
      </div>
      {adding && <AddDocModal cardId={cardId} onClose={() => setAdding(false)} onDone={(a) => { setD(a); setAdding(false); reload(); }} />}
      {proof && <ProofModal cardId={cardId} doc={proof} onClose={() => setProof(null)} />}
    </section>
  );
}

/** Manda um PDF ao portal: pode ser o contrato (gerado no orçamento), o projeto executivo ou outro arquivo. */
export function AddDocModal({ cardId, onClose, onDone, preset }: { cardId: string; onClose: () => void; onDone: (a: Admin) => void; preset?: { title: string; kind: string; blob: Blob; fileName: string; quoteId?: string } }) {
  const [f, setF] = useState({ title: preset?.title ?? '', kind: preset?.kind ?? 'PROJETO', needsSignature: true });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function send() {
    setErr(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('title', f.title.trim());
      fd.append('kind', f.kind);
      fd.append('needsSignature', String(f.needsSignature));
      if (preset?.quoteId) fd.append('quoteId', preset.quoteId);
      if (preset) fd.append('file', preset.blob, preset.fileName);
      else if (file) fd.append('file', file);
      onDone(await api.upload<Admin>(`/portal/cartao/${cardId}/documentos`, fd));
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Documento para o portal do cliente" onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy || !f.title.trim() || (!preset && !file)} onClick={send}>{busy ? 'Enviando…' : 'Mandar ao portal'}</button></>}>
      <ErrorBox error={err} />
      <label className="f">Título que o cliente vê<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Projeto executivo da cozinha" /></label>
      <label className="f">Tipo
        <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </label>
      {preset ? <p className="muted small">Arquivo: {preset.fileName}</p> : <label className="f">Arquivo PDF<input type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>}
      <label><input type="checkbox" checked={f.needsSignature} onChange={(e) => setF({ ...f, needsSignature: e.target.checked })} /> Pedir a assinatura do cliente</label>
      <p className="muted small">O cliente assina pelo celular com nome, CPF e o desenho da assinatura. Fica registrado o código do PDF (se o arquivo mudar, a assinatura não vale para o novo), a data, o endereço de internet e o aparelho. Documento assinado não pode ser tirado do portal.</p>
    </Modal>
  );
}

/** Comprovante da assinatura eletrônica: o que ficou registrado e a assinatura desenhada. */
function ProofModal({ cardId, doc, onClose }: { cardId: string; doc: PDoc; onClose: () => void }) {
  const [img, setImg] = useState<string | null>(null);
  useEffect(() => { api.fileLink(`/portal/cartao/${cardId}/documentos/${doc.id}/assinatura`).then(setImg).catch(() => setImg(null)); }, [cardId, doc.id]);
  return (
    <Modal title={`Comprovante de assinatura · ${doc.title}`} onClose={onClose} actions={<><button onClick={() => window.print()}>🖨️ Imprimir</button><button onClick={onClose}>✕ Fechar</button></>}>
      <table className="tbl"><tbody>
        <tr><th>Documento</th><td>{doc.title} ({doc.fileName})</td></tr>
        <tr><th>Assinado por</th><td>{doc.signerName} · {doc.signerDoc}</td></tr>
        <tr><th>Data e hora</th><td>{doc.signedAt && dt(doc.signedAt)}</td></tr>
        <tr><th>Endereço de internet (IP)</th><td>{doc.signerIp}</td></tr>
        <tr><th>Aparelho</th><td className="small">{doc.signerAgent}</td></tr>
        <tr><th>Código do PDF (SHA-256)</th><td className="small" style={{ wordBreak: 'break-all' }}>{doc.sha256}</td></tr>
      </tbody></table>
      {img && <img src={img} alt="Assinatura" style={{ maxWidth: '100%', border: '1px solid var(--border)', borderRadius: 8, marginTop: 10, background: '#fff' }} />}
      <p className="muted small">Assinatura eletrônica simples (Lei 14.063/2020): o cliente abriu o link do portal, leu o PDF, informou nome e CPF, desenhou a assinatura e marcou que concorda. O código SHA-256 prova que o PDF assinado é este arquivo.</p>
    </Modal>
  );
}
