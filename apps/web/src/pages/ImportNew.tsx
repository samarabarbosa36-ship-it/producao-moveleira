import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox } from '../ui';

export default function ImportNew() {
  const nav = useNavigate();
  const templates = useLoad(() => api.get<any[]>('/import-templates'), []);
  const [file, setFile] = useState<File | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [delimiter, setDelimiter] = useState('');
  const [encoding, setEncoding] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.append('file', file);
    if (templateId) form.append('templateId', templateId);
    if (delimiter) form.append('delimiter', delimiter);
    if (encoding) form.append('encoding', encoding);
    try {
      const r = await api.upload<{ id: string; duplicateOfLot: string | null }>('/imports', form);
      nav(`/importacoes/${r.id}${r.duplicateOfLot ? `?duplicado=${encodeURIComponent(r.duplicateOfLot)}` : ''}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1>Importar CSV de lote</h1>
      <form className="panel" onSubmit={submit}>
        <ErrorBox error={error} />
        <p className="muted">
          Envie o CSV gerado pelo Speedy. Nada é gravado como lote antes da sua conferência: o próximo passo mostra
          uma prévia com os erros encontrados. O arquivo original fica guardado junto com o lote.
        </p>
        <div className="row">
          <label className="f" style={{ flex: '1 1 280px' }}>Arquivo CSV
            <input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => setFile(e.target.files?.[0] ?? null)} required />
          </label>
          <label className="f">Modelo de importação
            <select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">Padrão</option>
              {templates.data?.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isDefault ? ' (padrão)' : ''}</option>)}
            </select>
          </label>
          <label className="f">Delimitador
            <select value={delimiter} onChange={(e) => setDelimiter(e.target.value)}>
              <option value="">Detectar</option>
              <option value=";">Ponto e vírgula (;)</option>
              <option value=",">Vírgula (,)</option>
              <option value={'\t'}>Tabulação</option>
              <option value="|">Barra vertical (|)</option>
            </select>
          </label>
          <label className="f">Codificação
            <select value={encoding} onChange={(e) => setEncoding(e.target.value)}>
              <option value="">Detectar</option>
              <option value="utf-8">UTF-8</option>
              <option value="windows-1252">Windows-1252 (ANSI)</option>
            </select>
          </label>
          <button className="primary" disabled={!file || busy}>{busy ? 'Lendo arquivo…' : 'Ler arquivo'}</button>
        </div>
      </form>
    </>
  );
}
