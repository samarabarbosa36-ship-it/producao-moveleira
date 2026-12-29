import { conferirUrl, ipPublico, lerLink, lerPagina, preco } from './link';

describe('Ler o puxador pela página da loja', () => {
  it('só abre endereço da internet, nunca da rede da fábrica nem do servidor', async () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.0.10', '172.20.1.1', '169.254.169.254', '100.100.1.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2002:7f00:1::', '64:ff9b::7f00:1', 'x']) expect([ip, ipPublico(ip)]).toEqual([ip, false]);
    for (const ip of ['8.8.8.8', '2606:4700::1111']) expect(ipPublico(ip)).toBe(true);
    for (const u of ['ftp://loja.com/a', 'file:///etc/passwd', 'http://localhost/a', 'http://SRV-ZYPHER:3000/', 'http://loja.com:5432/', 'http://a:b@loja.com/', 'http://127.1/', 'http://0x7f000001/', 'http://2130706433/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://srv.local/', 'nada']) expect(() => conferirUrl(u)).toThrow();
    expect(conferirUrl('https://www.loja.com.br/p/1?x=2').hostname).toBe('www.loja.com.br');
    await expect(lerLink('http://10.0.0.1/')).rejects.toThrow('página da internet');
  });
  it('entende preço escrito dos dois jeitos', () => {
    expect(['1.234,56', 'R$ 19,90', '19.9', 19.9, '1.234', '1,234.56', '', 'grátis', null, 0].map(preco)).toEqual([1234.56, 19.9, 19.9, 19.9, 1234, 1234.56, null, null, null, null]);
  });
  it('pega nome, foto e preço dos dados de produto', () => {
    const h = `<html><title>Loja</title><meta property="og:title" content="Outro"><script type="application/ld+json">{quebrado</script>
      <script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":["Product"],"name":"Puxador Al&ccedil;a &amp; Cia 128mm","image":["/f/1.jpg"],"offers":[{"price":"18.50"}]}]}</script></html>`;
    expect(lerPagina(h, 'https://loja.com/p/1')).toMatchObject({ foto: 'https://loja.com/f/1.jpg', preco: 18.5 });
    expect(lerPagina(h, 'https://loja.com/p/1').nome).toContain('& Cia 128mm');
  });
  it('sem dados de produto, usa as etiquetas de compartilhar e o título', () => {
    expect(lerPagina(`<meta content='Puxador Barra' property='og:title'><meta property="og:image" content="https://x.com/a.png"><meta property="product:price:amount" content="1.050,00">`, 'https://loja.com/')).toEqual({ nome: 'Puxador Barra', foto: 'https://x.com/a.png', preco: 1050 });
    expect(lerPagina('<title> Puxador\n  Preto </title>', 'https://loja.com/')).toEqual({ nome: 'Puxador Preto', foto: null, preco: null });
  });
});
