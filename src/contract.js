// Bản mã hóa của docs/DATA_CONTRACT.md. Đổi tên biến/topic thì sửa ở đây và trong tài liệu.
export const NUMERIC_SENSORS = ['temperature', 'humidity', 'gas', 'lux'];
export const ACTUATORS = ['lamp', 'fan', 'door', 'buzzer'];

export const TOPIC_ROOT = 'smarthome';
export const topic = (deviceId, kind) => `${TOPIC_ROOT}/${deviceId}/${kind}`;

export function parseTopic(name) {
  const [root, deviceId, kind, ...rest] = name.split('/');
  return root === TOPIC_ROOT && deviceId && kind && !rest.length ? { deviceId, kind } : null;
}

// null = không kiểm tra. Ngưỡng gas phải hiệu chỉnh lại theo cảm biến thật.
export const DEFAULT_THRESHOLDS = {
  temperature: { min: null, max: 35 },
  humidity: { min: null, max: 85 },
  gas: { min: null, max: 600 },
  lux: { min: null, max: null },
};

// Giá trị phải lùi qua ngưỡng một khoảng này thì cảnh báo mới tắt, tránh bật/tắt liên tục.
export const HYSTERESIS = { temperature: 0.5, humidity: 2, gas: 30, lux: 50 };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Trả về dữ liệu đã chuẩn hóa, hoặc null nếu không có trường nào hợp lệ. */
export function parseTelemetry(data) {
  if (!isObject(data)) return null;
  const out = {};
  for (const k of NUMERIC_SENSORS) out[k] = Number.isFinite(data[k]) ? data[k] : null;
  out.motion = typeof data.motion === 'boolean' ? data.motion : null;
  return Object.values(out).some((v) => v !== null) ? out : null;
}

/** State phải có đủ mọi thiết bị, nếu thiếu thì trả null. */
export function parseState(data) {
  if (!isObject(data)) return null;
  const out = {};
  for (const k of ACTUATORS) {
    if (typeof data[k] !== 'boolean') return null;
    out[k] = data[k];
  }
  return out;
}
