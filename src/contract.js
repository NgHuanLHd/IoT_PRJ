// Bản mã hóa của docs/DATA_CONTRACT.md (v2). Đổi tên biến/topic thì sửa ở đây và trong tài liệu.
export const NUMERIC_SENSORS = ['temperature', 'humidity', 'light'];
export const DIAG_METRICS = ['rssi', 'uptime_s', 'free_heap'];
export const SWITCHES = ['outdoor', 'outdoorAuto', 'room1', 'room2', 'room3', 'door'];
export const MODES = ['home', 'away', 'manual', 'auto'];
export const SCENES = ['none', 'leave_home', 'welcome_home', 'night'];
export const MAX_CARDS = 10;
const TARGETS = [...SWITCHES, 'mode', 'scene', 'rfidAdd', 'rfidRemove'];

export const TOPIC_ROOT = 'smarthome';
export const topic = (deviceId, kind) => `${TOPIC_ROOT}/${deviceId}/${kind}`;

export function parseTopic(name) {
  const [root, deviceId, kind, ...rest] = name.split('/');
  return root === TOPIC_ROOT && deviceId && kind && !rest.length ? { deviceId, kind } : null;
}

// null = không kiểm tra.
export const DEFAULT_THRESHOLDS = {
  temperature: { min: null, max: 35 },
  humidity: { min: null, max: 85 },
  light: { min: null, max: null },
};

// Giá trị phải lùi qua ngưỡng một khoảng này thì cảnh báo mới tắt, tránh bật/tắt liên tục.
export const HYSTERESIS = { temperature: 0.5, humidity: 2, light: 5 };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Trả về dữ liệu đã chuẩn hóa, hoặc null nếu không có trường nào hợp lệ. */
export function parseTelemetry(data) {
  if (!isObject(data)) return null;
  const out = {};
  for (const k of [...NUMERIC_SENSORS, ...DIAG_METRICS]) out[k] = Number.isFinite(data[k]) ? data[k] : null;
  return Object.values(out).some((v) => v !== null) ? out : null;
}

/** State phải có đủ mọi trường, nếu thiếu thì trả null. */
export function parseState(data) {
  if (!isObject(data)) return null;
  const { mode, scene, rfidCards } = data;
  if (SWITCHES.some((k) => typeof data[k] !== 'boolean')) return null;
  if (!MODES.includes(mode) || !SCENES.includes(scene)) return null;
  if (!Array.isArray(rfidCards) || rfidCards.some((c) => typeof c !== 'string')) return null;
  return { ...Object.fromEntries(SWITCHES.map((k) => [k, data[k]])), mode, scene, rfidCards };
}

/** Sự kiện ra vào: quẹt thẻ, mở/đóng cửa. */
export function parseAccess(data) {
  if (!isObject(data) || typeof data.event !== 'string') return null;
  return {
    event: data.event,
    detail: typeof data.detail === 'string' ? data.detail : null,
    door: typeof data.door === 'boolean' ? data.door : null,
    mode: typeof data.mode === 'string' ? data.mode : null,
  };
}

/** Kiểm tra lệnh từ giao diện. Trả về { target, value } đã chuẩn hóa, hoặc { error }. */
export function parseCommand(data) {
  const { target, value } = isObject(data) ? data : {};
  if (SWITCHES.includes(target)) {
    return typeof value === 'boolean' ? { target, value } : { error: 'value phải là true hoặc false' };
  }
  const allowed = { mode: MODES, scene: SCENES }[target];
  if (allowed) {
    return allowed.includes(value) ? { target, value } : { error: `value phải là một trong: ${allowed.join(', ')}` };
  }
  if (target === 'rfidAdd' || target === 'rfidRemove') {
    // Giống normalizeCardUid() trong firmware: 2 đến 10 byte viết dạng hex.
    return typeof value === 'string' && /^([0-9a-f]{2}){2,10}$/i.test(value.trim())
      ? { target, value: value.trim().toUpperCase() }
      : { error: 'Mã thẻ phải là chuỗi hex có số ký tự chẵn, từ 4 đến 20 ký tự' };
  }
  return { error: `target phải là một trong: ${TARGETS.join(', ')}` };
}
