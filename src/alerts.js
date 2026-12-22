import { HYSTERESIS, NUMERIC_SENSORS } from './contract.js';

/** So dữ liệu mới với ngưỡng; chỉ trả về cảnh báo vừa bắt đầu hoặc vừa kết thúc. */
export async function checkAlerts(db, deviceId, telemetry, ts) {
  const thresholds = await db.thresholds();
  const events = [];

  for (const metric of NUMERIC_SENSORS) {
    const value = telemetry[metric];
    if (value === null) continue; // cảm biến lỗi: giữ nguyên tình trạng cũ
    const { min, max } = thresholds[metric];
    const open = await db.openAlert(deviceId, metric);

    if (open) {
      const margin = HYSTERESIS[metric];
      const still = open.type === 'high'
        ? max !== null && value > max - margin
        : min !== null && value < min + margin;
      if (still) continue;
      await db.endAlert(open.id, ts);
      events.push({
        id: open.id, deviceId, metric, type: open.type, value,
        threshold: open.threshold, active: false, ts,
      });
    }

    const type = max !== null && value > max ? 'high' : min !== null && value < min ? 'low' : null;
    if (type) {
      const alert = { deviceId, metric, type, value, threshold: type === 'high' ? max : min, ts };
      events.push({ id: await db.addAlert(alert), ...alert, active: true });
    }
  }
  return events;
}
