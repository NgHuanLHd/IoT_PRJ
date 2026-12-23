import { useEffect, useId, useRef, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'

export function Field({ label, hint, ...input }) {
  const id = useId()
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <input id={id} required aria-describedby={hint ? id + 'h' : undefined} {...input} />
    {hint && <small id={id + 'h'}>{hint}</small>}
  </div>
}

export function PasswordField({ label = 'Mật khẩu', fresh, ...input }) {
  const id = useId()
  const [shown, setShown] = useState(false)
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <div className="with-button">
      <input id={id} name="password" type={shown ? 'text' : 'password'} required maxLength={128} minLength={fresh ? 8 : undefined}
        autoComplete={fresh ? 'new-password' : 'current-password'} aria-describedby={fresh ? id + 'h' : undefined} {...input} />
      <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}>{shown ? <EyeOff size={18} /> : <Eye size={18} />}</button>
    </div>
    {fresh && <small id={id + 'h'}>Từ 8 ký tự trở lên. Đừng dùng lại mật khẩu của tài khoản khác.</small>}
  </div>
}

/** Form tự lo trạng thái đang gửi và hiện lỗi. onSubmit nhận dữ liệu form dạng object. */
export function Form({ onSubmit, action, busyText = 'Đang gửi…', children, className = '' }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    setBusy(true)
    setError('')
    try {
      await onSubmit(Object.fromEntries(new FormData(form)), form)
    } catch (cause) {
      setError(cause.message)
    } finally {
      setBusy(false)
    }
  }
  return <form className={'form ' + className} onSubmit={submit}>
    {children}
    {error && <p className="form-error" role="alert">{error}</p>}
    <button type="submit" className="primary" disabled={busy}>{busy ? busyText : action}</button>
  </form>
}

/** Hộp hỏi lại trước những việc khó quay lại. */
export function Confirm({ title, action, danger, onConfirm, onClose, children }) {
  const ref = useRef(null)
  useEffect(() => { ref.current.showModal() }, [])
  return <dialog ref={ref} className="confirm" onClose={onClose} aria-label={title}>
    <h2>{title}</h2>
    <p>{children}</p>
    <div className="confirm-buttons">
      <button type="button" onClick={() => ref.current.close()}>Hủy</button>
      <button type="button" className={danger ? 'danger' : 'primary'} onClick={() => { onConfirm(); ref.current.close() }}>{action}</button>
    </div>
  </dialog>
}
