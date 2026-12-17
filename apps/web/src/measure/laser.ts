/**
 * Trena a laser pelo Bluetooth do navegador (Web Bluetooth: Chrome/Edge no Android, Windows e Mac).
 * Precisa de endereço seguro (https, o do Tailscale) ou "localhost". iPhone/Safari não tem Bluetooth no navegador.
 *
 * Protocolos conhecidos:
 * - Bosch GLM (50 C, 50-27 C/CG, 100 C...): serviço 02a6c0d0…, liga o envio automático com C0 55 02 01 00 1A;
 *   cada medida chega como C0 55 10 06 … com a distância em metros (float32) a partir do byte 7.
 * - Leica DISTO (D1, D110, D2, X3, X4...): serviço 3ab10100…, distância em metros (float32) no começo da notificação.
 * Outras marcas: quase todas têm "modo teclado" (HID): a medida é digitada no campo que estiver selecionado.
 */

const BOSCH_SERVICE = '02a6c0d0-0451-4000-b000-fb3210111989';
const BOSCH_CHAR = '02a6c0d1-0451-4000-b000-fb3210111989';
const LEICA_SERVICE = '3ab10100-f831-4395-b29d-570977d5bf94';
const LEICA_DISTANCE = ['3ab10101-f831-4395-b29d-570977d5bf94', '3ab1010d-f831-4395-b29d-570977d5bf94'];

export type LaserState = { status: 'off' | 'connecting' | 'on' | 'error'; name?: string; brand?: string; message?: string };
type Listener = (mm: number) => void;

const listeners = new Set<Listener>();
const stateListeners = new Set<(s: LaserState) => void>();
let state: LaserState = { status: 'off' };
let device: any = null;
let lastAt = 0;
let lastMm = 0;

function setState(s: LaserState) {
  state = s;
  stateListeners.forEach((f) => f(s));
}
export const laserState = () => state;
export function onLaserState(f: (s: LaserState) => void) {
  stateListeners.add(f);
  return () => void stateListeners.delete(f);
}
export function onReading(f: Listener) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
/** Medida nova (em mm) para quem estiver ouvindo. A trena às vezes manda a mesma medida duas vezes seguidas. */
export function emitReading(mm: number) {
  if (!Number.isFinite(mm) || mm <= 0 || mm > 300000) return;
  const now = Date.now();
  if (Math.abs(mm - lastMm) < 0.5 && now - lastAt < 800) return;
  lastAt = now;
  lastMm = mm;
  listeners.forEach((f) => f(Math.round(mm)));
}

/** Por que o Bluetooth não está disponível aqui (null = disponível). */
export function bluetoothProblem(): string | null {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return 'No iPhone o navegador não conecta com Bluetooth. Use a trena no modo teclado ou digite as medidas (ou use o app Bluefy).';
  if (!window.isSecureContext) return 'O Bluetooth do navegador só funciona no endereço seguro (https) do sistema, o do Tailscale. Aqui dá para digitar as medidas.';
  if (!(navigator as any).bluetooth) return 'Este navegador não tem Bluetooth. Use o Chrome (Android ou computador).';
  return null;
}

/** "3,250" ou "3.25 m" = metros; "3250" = mm; "325 cm" = cm. Devolve mm. */
export function parseMeasure(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, '');
  const m = /^(\d+(?:[.,]\d+)?)(mm|cm|m)?$/.exec(t);
  if (!m) return null;
  const n = Number(m[1].replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2] ?? (/[.,]/.test(m[1]) && n < 100 ? 'm' : 'mm');
  return Math.round(unit === 'm' ? n * 1000 : unit === 'cm' ? n * 10 : n);
}

export async function connectLaser() {
  const problem = bluetoothProblem();
  if (problem) {
    setState({ status: 'error', message: problem });
    return;
  }
  setState({ status: 'connecting' });
  try {
    const bt = (navigator as any).bluetooth;
    device = await bt.requestDevice({
      filters: [{ services: [BOSCH_SERVICE] }, { services: [LEICA_SERVICE] }, { namePrefix: 'GLM' }, { namePrefix: 'Bosch' }, { namePrefix: 'PLR' }, { namePrefix: 'DISTO' }, { namePrefix: 'Leica' }],
      optionalServices: [BOSCH_SERVICE, LEICA_SERVICE],
    });
    device.addEventListener('gattserverdisconnected', () => setState({ status: 'off', name: device?.name, message: 'Trena desconectada.' }));
    const server = await device.gatt.connect();
    const services = await server.getPrimaryServices();
    const uuids = services.map((s: any) => s.uuid);
    if (uuids.includes(BOSCH_SERVICE)) {
      const ch = await (await server.getPrimaryService(BOSCH_SERVICE)).getCharacteristic(BOSCH_CHAR);
      ch.addEventListener('characteristicvaluechanged', (e: any) => {
        const v: DataView = e.target.value;
        if (v.byteLength >= 11 && v.getUint8(0) === 0xc0 && v.getUint8(1) === 0x55 && v.getUint8(2) === 0x10) emitReading(v.getFloat32(7, true) * 1000);
      });
      await ch.startNotifications();
      await ch.writeValue(new Uint8Array([0xc0, 0x55, 0x02, 0x01, 0x00, 0x1a]));
      setState({ status: 'on', name: device.name, brand: 'Bosch' });
      return;
    }
    if (uuids.includes(LEICA_SERVICE)) {
      const svc = await server.getPrimaryService(LEICA_SERVICE);
      let n = 0;
      for (const ch of await svc.getCharacteristics()) {
        if (!LEICA_DISTANCE.includes(ch.uuid) || !(ch.properties.notify || ch.properties.indicate)) continue;
        ch.addEventListener('characteristicvaluechanged', (e: any) => {
          const v: DataView = e.target.value;
          if (v.byteLength >= 4) emitReading(v.getFloat32(0, true) * 1000);
        });
        await ch.startNotifications();
        n++;
      }
      if (n) {
        setState({ status: 'on', name: device.name, brand: 'Leica' });
        return;
      }
    }
    device.gatt.disconnect();
    setState({ status: 'error', name: device.name, message: `Conectei em "${device.name ?? 'trena'}", mas não conheço como ela manda as medidas. Use o modo teclado da trena ou digite. Me diga a marca e o modelo para eu incluir.` });
  } catch (e) {
    const msg = (e as Error).message ?? '';
    setState({ status: /cancel/i.test(msg) || (e as Error).name === 'NotFoundError' ? 'off' : 'error', message: /cancel/i.test(msg) || (e as Error).name === 'NotFoundError' ? undefined : `Não consegui conectar: ${msg}` });
  }
}

export function disconnectLaser() {
  try {
    device?.gatt?.disconnect();
  } catch {
    /* já desconectada */
  }
  setState({ status: 'off' });
}
