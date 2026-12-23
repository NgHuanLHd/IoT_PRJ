export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Gọi task lặp lại; chờ lần trước xong mới hẹn lần sau để không dồn yêu cầu khi mạng chậm.
 * task trả về một số thì lần sau chờ chừng đó mili-giây thay cho ms.
 */
export function startPolling(task, ms) {
  let active = true
  let timer
  const run = async () => {
    const next = await task(() => active)
    if (active) timer = setTimeout(run, next ?? ms)
  }
  run()
  return () => { active = false; clearTimeout(timer) }
}
