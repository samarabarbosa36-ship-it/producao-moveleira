import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { LabelElement, LabelSvg, LabelTemplate } from './LabelRender';
import { LOGO_URL, SAMPLE_ITEMS, logoDataUrl, withLogo } from './LabelSamples';

type Preset = { key: string; type: 'PECA' | 'RETALHO' | 'VOLUME' | 'MODULO' | 'FERRAMENTA'; name: string; description: string; elements: LabelElement[] };

const TYPE_LABEL = { PECA: 'Etiquetas de peças', RETALHO: 'Etiquetas de retalhos', VOLUME: 'Etiquetas de volumes (embalagem)', MODULO: 'Etiquetas de módulos (Pré Montagem)', FERRAMENTA: 'Etiquetas de ferramentas (almoxarifado)' } as const;
const TYPE_SHORT = { PECA: 'Peças', RETALHO: 'Retalhos', VOLUME: 'Volumes', MODULO: 'Módulos', FERRAMENTA: 'Ferramentas' } as const;
const TYPES = ['PECA', 'RETALHO', 'VOLUME', 'MODULO', 'FERRAMENTA'] as const;

export default function LabelTemplates() {
  const { can } = useAuth();
  const nav = useNavigate();
  const { data, error, loading, reload } = useLoad<LabelTemplate[]>(() => api.get('/label-templates'), []);
  const presets = useLoad<Preset[]>(() => api.get('/label-templates/presets'), []);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [sample, setSample] = useState(true);
  const [busy, setBusy] = useState('');
  const edit = can('labels.manage');

  /** Salva o modelo pronto (com a logo embutida) e, se pedido, abre no editor. */
  const usePreset = async (p: Preset, customize: boolean) => {
    setErr(null);
    setOk(null);
    setBusy(p.key);
    try {
      const needsLogo = p.elements.some((e) => e.type === 'image' && !e.src);
      const elements = needsLogo ? withLogo(p.elements, await logoDataUrl()) : p.elements;
      const existing = (data ?? []).find((t) => t.type === p.type && t.name === p.name);
      if (customize) {
        let name = `${p.name} (meu)`;
        for (let i = 2; (data ?? []).some((t) => t.type === p.type && t.name === name); i++) name = `${p.name} (meu ${i})`;
        const c = await api.post<LabelTemplate>('/label-templates', { type: p.type, name, widthMm: 100, heightMm: 50, elements, isDefault: false });
        nav(`/etiquetas/${c.id}`);
        return;
      }
      if (existing) await api.patch(`/label-templates/${existing.id}`, { isDefault: true, elements });
      else await api.post('/label-templates', { type: p.type, name: p.name, widthMm: 100, heightMm: 50, elements, isDefault: true });
      setOk(`"${p.name}" ${existing ? 'foi atualizado e ' : ''}agora é o modelo padrão de ${TYPE_SHORT[p.type].toLowerCase()}.`);
      reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const duplicate = async (t: LabelTemplate) => {
    setErr(null);
    try {
      const c = await api.post<LabelTemplate>('/label-templates', { ...t, id: undefined, name: `${t.name} (cópia)`, isDefault: false });
      nav(`/etiquetas/${c.id}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const remove = async (t: LabelTemplate) => {
    if (!window.confirm(`Excluir o modelo "${t.name}"?`)) return;
    setErr(null);
    try {
      await api.del(`/label-templates/${t.id}`);
      reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const makeDefault = async (t: LabelTemplate) => {
    setErr(null);
    try {
      await api.patch(`/label-templates/${t.id}`, { isDefault: true });
      reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div>
      <div className="spread">
        <h1 style={{ margin: 0 }}>Modelos de etiqueta</h1>
        {edit && (
          <div className="row">
            <Link className="btn" to="/etiquetas/novo?tipo=PECA">+ Modelo de peça</Link>
            <Link className="btn" to="/etiquetas/novo?tipo=RETALHO">+ Modelo de retalho</Link>
            <Link className="btn" to="/etiquetas/novo?tipo=VOLUME">+ Modelo de volume</Link>
            <Link className="btn" to="/etiquetas/novo?tipo=MODULO">+ Modelo de módulo</Link>
            <Link className="btn" to="/etiquetas/novo?tipo=FERRAMENTA">+ Modelo de ferramenta</Link>
          </div>
        )}
      </div>
      <p className="muted small">
        Para imprimir, abra o plano de corte de um lote e use o botão <b>Etiquetas</b>, ou selecione retalhos na tela <Link to="/retalhos">Retalhos</Link>. Etiquetas de volume saem ao fechar o volume em <Link to="/embalagem">Embalagem</Link>.
        O modelo marcado como padrão já vem escolhido na impressão.
      </p>
      <ErrorBox error={error || err || presets.error} />
      {ok && <div className="alert ok">{ok}</div>}
      <Loading show={loading} />

      <div className="panel">
        <h2>Galeria de modelos prontos (100 × 50 mm)</h2>
        <p className="muted small">
          Escolha o que fica mais fácil de ler na fábrica. <b>Usar como padrão</b> salva o modelo e ele já vem escolhido na impressão.
          <b> Personalizar</b> abre uma cópia no editor para mudar o que quiser. As pré-visualizações usam dados de exemplo.
        </p>
        {TYPES.map((type) => (
          <div key={type}>
            <h3 className="lt-h3">{TYPE_SHORT[type]}</h3>
            <div className="lt-grid">
              {(presets.data ?? []).filter((p) => p.type === type).map((p) => {
                const inUse = (data ?? []).find((t) => t.type === type && t.name === p.name);
                const outdated = !!inUse && sameShape(inUse.elements) !== sameShape(p.elements);
                return (
                  <div key={p.key} className={`lt-card${inUse?.isDefault ? ' in-use' : ''}`}>
                    <div className="lt-prev">
                      <LabelSvg template={{ name: p.name, type, widthMm: 100, heightMm: 50, elements: withLogo(p.elements, LOGO_URL) }} item={SAMPLE_ITEMS[type]} />
                    </div>
                    <b>{p.name}</b> {inUse?.isDefault && <span className="badge ok">padrão em uso</span>} {outdated && <span className="badge warn">versão nova disponível</span>}
                    <div className="muted small" style={{ minHeight: 32 }}>{p.description}</div>
                    {edit && (
                      <div className="row" style={{ marginTop: 6 }}>
                        {(!inUse?.isDefault || outdated) && (
                          <button className="primary" disabled={!!busy} onClick={() => usePreset(p, false)}>{outdated ? 'Atualizar para a versão nova' : 'Usar como padrão'}</button>
                        )}
                        <button disabled={!!busy} onClick={() => usePreset(p, true)}>Personalizar</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="spread" style={{ marginTop: 8 }}>
        <h2 style={{ margin: 0 }}>Modelos salvos</h2>
        <label className="small"><input type="checkbox" checked={sample} onChange={(e) => setSample(e.target.checked)} /> Mostrar com dados de exemplo</label>
      </div>
      {TYPES.map((type) => (
        <div key={type} className="panel">
          <h2>{TYPE_LABEL[type]}</h2>
          <div className="lt-grid">
            {(data ?? []).filter((t) => t.type === type).map((t) => (
              <div key={t.id} className="lt-card">
                <div className="lt-prev"><LabelSvg template={t} item={sample ? SAMPLE_ITEMS[t.type] : undefined} /></div>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <b>{t.name}</b> {t.isDefault && <span className="badge ok">padrão</span>}
                    <div className="muted small">{Number(t.widthMm)} × {Number(t.heightMm)} mm · {t.elements.length} elementos</div>
                  </div>
                </div>
                {edit && (
                  <div className="row" style={{ marginTop: 6 }}>
                    <Link className="btn" to={`/etiquetas/${t.id}`}>✏️ Editar</Link>
                    <button onClick={() => duplicate(t)}>📄 Duplicar</button>
                    {!t.isDefault && <button onClick={() => makeDefault(t)}>Tornar padrão</button>}
                    <button className="link err-text" onClick={() => remove(t)}>🗑️ Excluir</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Compara modelos sem a imagem da logo (a salva vai embutida, a da galeria vem por endereço). */
function sameShape(els: LabelElement[]): string {
  return JSON.stringify(els.map(({ src: _src, ...rest }) => Object.keys(rest).sort().map((k) => [k, (rest as Record<string, unknown>)[k]])));
}
