import { api } from '../api';
import { useAuth } from '../auth';
import { BigTile, type Tone } from '../easy';
import { useLoad } from '../hooks';
import { ErrorBox } from '../ui';

type Tile = { show: boolean; to: string; icon: string; tone: Tone; label: string; count?: number | null; hint?: string };
type PackRow = { volumes: { total: number; open: number; closed: number; shipped: number } };

/** Início da fábrica: um botão gigante para cada serviço. A pessoa escolhe pela cor e pelo desenho, sem procurar no menu. */
export default function FactoryHome() {
  const { me, can } = useAuth();
  const see = can('lots.view');
  const cut = useLoad<{ cut: number; sheets: unknown[] }[]>(() => (see ? api.get('/scans/corte/chapas') : Promise.resolve([])), []);
  const other = useLoad<{ pending: number } | null>(() => (see ? api.get('/other-side/summary') : Promise.resolve(null)), []);
  const pack = useLoad<PackRow[]>(() => (see ? api.get('/packing/projects') : Promise.resolve([])), []);
  const dash = useLoad<{ openDamages: number } | null>(() => (see ? api.get('/dashboard') : Promise.resolve(null)), []);
  const sheetsLeft = cut.data?.reduce((n, l) => n + l.sheets.length - l.cut, 0);
  const toLoad = pack.data?.reduce((n, p) => n + p.volumes.closed, 0);

  const scan = can('production.scan');
  const tiles: Tile[] = [
    { show: scan, to: '/apontamento?etapa=Corte', icon: 'corte', tone: 'azul', label: 'Corte', count: sheetsLeft, hint: sheetsLeft === 1 ? 'chapa' : 'chapas' },
    { show: scan, to: '/apontamento?etapa=Duplagem', icon: 'duplagem', tone: 'roxo', label: 'Duplagem' },
    { show: scan, to: '/apontamento?etapa=Fitagem', icon: 'fitagem', tone: 'laranja', label: 'Fitagem' },
    { show: see, to: '/outro-lado', icon: 'virar', tone: 'petroleo', label: 'Outro lado', count: other.data?.pending, hint: other.data?.pending === 1 ? 'peça' : 'peças' },
    { show: see, to: '/embalagem', icon: 'embalar', tone: 'marrom', label: 'Embalar' },
    { show: see, to: '/embalagem?fazer=carregar', icon: 'carregar', tone: 'chumbo', label: 'Carregar', count: toLoad, hint: toLoad === 1 ? 'volume' : 'volumes' },
    { show: see, to: '/avarias', icon: 'defeito', tone: 'vermelho', label: 'Peça com defeito', count: dash.data?.openDamages, hint: 'sem repor' },
    { show: can('offcuts.view'), to: '/retalhos', icon: 'retalho', tone: 'oliva', label: 'Retalhos' },
    { show: see, to: '/lotes', icon: 'lotes', tone: 'azul', label: 'Lotes' },
    { show: true, to: '/ponto', icon: 'ponto', tone: 'ciano', label: 'Bater ponto' },
    { show: can('tickets.create'), to: '/chamados/novo', icon: 'ajuda', tone: 'rosa', label: 'Pedir ajuda' },
    { show: see, to: '/manutencao', icon: 'maquina', tone: 'chumbo', label: 'Máquinas' },
  ];
  return (
    <div className="ez-home">
      <h1>Olá, {me?.name.split(/\s+/)[0]}! O que você vai fazer?</h1>
      <ErrorBox error={cut.error ?? other.error ?? pack.error ?? dash.error} />
      <div className="ez-tiles">
        {tiles.filter((t) => t.show).map(({ show: _show, ...t }) => <BigTile key={t.to} {...t} />)}
      </div>
    </div>
  );
}
