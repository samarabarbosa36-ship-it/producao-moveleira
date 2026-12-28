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
 * ?tipo=VOLUME&ids=a,b | &projeto=<id> volumes da embalagem (um, ou todos os fechados do projeto)
 * ?tipo=MODULO&projeto=<id>          módulos da Pré Montagem do projeto
 * ?tipo=FERRAMENTA[&ids=a,b]         ferramentas do almoxarifado (sem ids = todas)
 * Cada etiqueta sai numa página do tamanho do modelo; na impressora, use papel do mesmo tamanho.
 */
export default function LabelPrint() {
  const [sp] = useSearchParams();
  const tipo = sp.get('tipo');
  const type = tipo === 'RETALHO' ? 'RETALHO' : tipo === 'VOLUME' ? 'VOLUME' : tipo === 'MODULO' ? 'MODULO' : tipo === 'FERRAMENTA' ? 'FERRAMENTA' : 'PECA';
  const projectId = sp.get('projeto');
  const plan = sp.get('plano');
  const sheet = sp.get('chapa');
  const ids = sp.get('ids');
  const [tplId, setTplId] = useState<string | null>(sp.get('modelo'));
  const [from, setFrom] = useState('');
  // Algumas impressoras térmicas trabalham com o papel de 100 × 50 "em pé" (50 de largura): aí a etiqueta sai girada.
  const [portrait, setPortrait] = useState(() => {
    try { return localStorage.getItem('etiqueta-em-pe') === '1'; } catch { return false; }
  });
  const setOrient = (v: boolean) => {
    setPortrait(v);
    try { localStorage.setItem('etiqueta-em-pe', v ? '1' : '0'); } catch { /* sem armazenamento */ }
  };
  const [to, setTo] = useState('');

  const templates = useLoad<LabelTemplate[]>(() => api.get(`/label-templates?type=${type}`), [type]);
  const data = useLoad<{ items: LabelItem[]; sheets?: SheetLayout[] }>(() => {
    if (type === 'PECA') return api.get(`/cut-plans/${plan}/labels${sheet ? `?sheet=${sheet}` : ''}`);
    if (type === 'MODULO') return api.get(`/module-labels?projectId=${projectId}`);
    // O QR da ferramenta abre a tela dela neste mesmo endereço (o servidor manda só o caminho).
    if (type === 'FERRAMENTA') {
      return api.get<{ items: LabelItem[] }>(`/tool-labels${ids ? `?ids=${encodeURIComponent(ids)}` : ''}`).then((r) => ({
        items: r.items.map((it) => ({ ...it, vars: { ...it.vars, LINK: it.vars.LINK?.startsWith('/') ? window.location.origin + it.vars.LINK : it.vars.LINK } })),
      }));
    }
    if (type === 'VOLUME') return api.get(`/volume-labels?${ids ? `ids=${encodeURIComponent(ids)}` : `projectId=${projectId}`}`);
    return api.get(`/offcut-labels?${ids ? `ids=${encodeURIComponent(ids)}` : `planId=${plan}`}`);
  }, [type, plan, sheet, ids, projectId]);

  const list = templates.data ?? [];
  const tpl = list.find((t) => t.id === tplId) ?? list.find((t) => t.isDefault) ?? list[0];
  const sheets = useMemo(() => new Map((data.data?.sheets ?? []).map((s) => [s.index, s])), [data.data]);
  const all = data.data?.items ?? [];
  const a = Math.max(1, Number(from) || 1);
  const b = Math.min(all.length, Number(to) || all.length);
  const items = all.slice(a - 1, b);
  const W = tpl ? Number(tpl.widthMm) : 100;
  const H = tpl ? Number(tpl.heightMm) : 50;
  const PW = portrait ? H : W;
  const PH = portrait ? W : H;

  return (
    <div className="lp">
      <style>{`@page { size: ${PW}mm ${PH}mm; margin: 0; } @media print { html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; } }`}</style>
      <div className="lp-bar no-print">
        <button className="link" onClick={() => (window.history.length > 1 ? window.history.back() : window.close())}>← Voltar</button>
        <b>Etiquetas de {type === 'PECA' ? 'peças' : type === 'VOLUME' ? 'volumes' : type === 'MODULO' ? 'módulos' : type === 'FERRAMENTA' ? 'ferramentas' : 'retalhos'}{sheet ? ` · chapa ${sheet}` : ''}</b>
        <label className="f">Modelo
          <select value={tpl?.id ?? ''} onChange={(e) => setTplId(e.target.value)}>
            {list.map((t) => <option key={t.id} value={t.id}>{t.name} ({Number(t.widthMm)}×{Number(t.heightMm)} mm)</option>)}
          </select>
        </label>
        <label className="f">Da etiqueta<input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="1" inputMode="numeric" style={{ width: 70 }} /></label>
        <label className="f">até<input value={to} onChange={(e) => setTo(e.target.value)} placeholder={String(all.length)} inputMode="numeric" style={{ width: 70 }} /></label>
        <label className="f">Papel na impressora
          <select value={portrait ? 'v' : 'h'} onChange={(e) => setOrient(e.target.value === 'v')}>
            <option value="h">Deitado ({W} × {H} mm)</option>
            <option value="v">Em pé ({H} × {W} mm, etiqueta girada)</option>
          </select>
        </label>
        <span className="muted">{items.length} etiqueta(s)</span>
        <button className="primary" disabled={!tpl || !items.length} onClick={() => window.print()}>🖨 Imprimir</button>
        <Link to="/etiquetas">Editar modelos</Link>
      </div>
      <div className="no-print" style={{ padding: '0 16px' }}>
        <ErrorBox error={templates.error || data.error} />
        <Loading show={templates.loading || data.loading} />
        {!data.loading && !all.length && !data.error && (
          <p className="muted">{type === 'RETALHO' ? 'Nenhum retalho encontrado. Os retalhos do plano entram no estoque quando o plano é aprovado.' : type === 'VOLUME' ? 'Nenhum volume fechado.' : type === 'MODULO' ? 'Nenhum módulo de Pré Montagem no projeto.' : type === 'FERRAMENTA' ? 'Nenhuma ferramenta cadastrada.' : 'Nenhuma peça no plano.'}</p>
        )}
        {tpl && items.length > 0 && (
          <p className="muted small">
            Cada etiqueta sai numa página de exatamente {PW} × {PH} mm. Na janela de impressão, escolha a impressora de etiquetas,
            tamanho do papel {PW} × {PH} mm (o mesmo cadastrado no driver da impressora), margens "Nenhuma", escala 100% e desmarque "Cabeçalhos e rodapés".
            Se a etiqueta sair cortada ou deitada no rolo, troque "Papel na impressora" para {portrait ? 'deitado' : 'em pé'}.
          </p>
        )}
      </div>
      {tpl && (
        <div className="lp-list">
          {items.map((it) => (
            <div key={it.key} className="lp-page" style={{ width: `${PW}mm`, height: `calc(${PH}mm - 0.5mm)` }}>
              <LabelSvg template={tpl} item={it} sheet={it.sheet ? sheets.get(it.sheet.index) : undefined} rotated={portrait} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
