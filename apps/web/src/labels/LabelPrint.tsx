import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { LabelItem, LabelSvg, LabelTemplate, SheetLayout } from './LabelRender';

/**
 * Página de impressão de etiquetas (abre em aba própria, sem o menu).
 * ?tipo=PECA&plano=<id>[&chapa=N]   etiquetas das peças do plano
 * ?tipo=RETALHO&plano=<id>           retalhos que vieram do plano
 * ?tipo=RETALHO&ids=a,b,c            retalhos escolhidos na tela de Retalhos
 * Cada etiqueta sai numa página do tamanho do modelo; na impressora, use papel do mesmo tamanho.
 */
export default function LabelPrint() {
  const [sp] = useSearchParams();
  const type = sp.get('tipo') === 'RETALHO' ? 'RETALHO' : 'PECA';
  const plan = sp.get('plano');
  const sheet = sp.get('chapa');
  const ids = sp.get('ids');
  const [tplId, setTplId] = useState<string | null>(sp.get('modelo'));
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const templates = useLoad<LabelTemplate[]>(() => api.get(`/label-templates?type=${type}`), [type]);
  const data = useLoad<{ items: LabelItem[]; sheets?: SheetLayout[] }>(() => {
    if (type === 'PECA') return api.get(`/cut-plans/${plan}/labels${sheet ? `?sheet=${sheet}` : ''}`);
    return api.get(`/offcut-labels?${ids ? `ids=${encodeURIComponent(ids)}` : `planId=${plan}`}`);
  }, [type, plan, sheet, ids]);

  const list = templates.data ?? [];
  const tpl = list.find((t) => t.id === tplId) ?? list.find((t) => t.isDefault) ?? list[0];
  const sheets = useMemo(() => new Map((data.data?.sheets ?? []).map((s) => [s.index, s])), [data.data]);
  const all = data.data?.items ?? [];
  const a = Math.max(1, Number(from) || 1);
  const b = Math.min(all.length, Number(to) || all.length);
  const items = all.slice(a - 1, b);
  const W = tpl ? Number(tpl.widthMm) : 100;
  const H = tpl ? Number(tpl.heightMm) : 50;

  return (
    <div className="lp">
      <style>{`@page { size: ${W}mm ${H}mm; margin: 0; }`}</style>
      <div className="lp-bar no-print">
        <button className="link" onClick={() => (window.history.length > 1 ? window.history.back() : window.close())}>← Voltar</button>
        <b>Etiquetas de {type === 'PECA' ? 'peças' : 'retalhos'}{sheet ? ` · chapa ${sheet}` : ''}</b>
        <label className="f">Modelo
          <select value={tpl?.id ?? ''} onChange={(e) => setTplId(e.target.value)}>
            {list.map((t) => <option key={t.id} value={t.id}>{t.name} ({Number(t.widthMm)}×{Number(t.heightMm)} mm)</option>)}
          </select>
        </label>
        <label className="f">Da etiqueta<input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="1" inputMode="numeric" style={{ width: 70 }} /></label>
        <label className="f">até<input value={to} onChange={(e) => setTo(e.target.value)} placeholder={String(all.length)} inputMode="numeric" style={{ width: 70 }} /></label>
        <span className="muted">{items.length} etiqueta(s)</span>
        <button className="primary" disabled={!tpl || !items.length} onClick={() => window.print()}>🖨 Imprimir</button>
        <Link to="/etiquetas">Editar modelos</Link>
      </div>
      <div className="no-print" style={{ padding: '0 16px' }}>
        <ErrorBox error={templates.error || data.error} />
        <Loading show={templates.loading || data.loading} />
        {!data.loading && !all.length && !data.error && (
          <p className="muted">{type === 'RETALHO' ? 'Nenhum retalho encontrado. Os retalhos do plano entram no estoque quando o plano é aprovado.' : 'Nenhuma peça no plano.'}</p>
        )}
        {tpl && items.length > 0 && (
          <p className="muted small">
            Na janela de impressão, escolha a impressora de etiquetas, papel de {W} × {H} mm, margens "Nenhuma" e escala 100%.
          </p>
        )}
      </div>
      {tpl && (
        <div className="lp-list">
          {items.map((it) => (
            <div key={it.key} className="lp-page" style={{ width: `${W}mm`, height: `${H}mm` }}>
              <LabelSvg template={tpl} item={it} sheet={it.sheet ? sheets.get(it.sheet.index) : undefined} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
