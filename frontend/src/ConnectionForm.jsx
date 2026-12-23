import { cleanBase, cleanDeviceId, defaultConnection } from './lib/storage'
import { Field, Form } from './ui'

/** Phần kỹ thuật, chỉ dùng khi cài đặt hoặc thử với mock. */
export default function ConnectionForm({ connection, onConnect }) {
  return <>
    <Form action="Lưu và kết nối" onSubmit={async (form) => onConnect({ baseUrl: cleanBase(form.baseUrl), deviceId: cleanDeviceId(form.deviceId) })}>
      <Field label="Địa chỉ máy chủ" name="baseUrl" type="url" defaultValue={connection.baseUrl || defaultConnection.baseUrl} />
      <Field label="Mã thiết bị" name="deviceId" autoComplete="off" autoCapitalize="none" defaultValue={connection.deviceId} hint="Mạch thật là esp32-01, mạch giả lập là mock-01." />
    </Form>
    <button type="button" className="text-button" onClick={() => onConnect({ ...connection, baseUrl: '' })}>Xem bản demo (dữ liệu giả)</button>
  </>
}
