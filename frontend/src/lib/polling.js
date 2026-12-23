export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Gọi task lặp lại; chờ lần trước xong mới hẹn lần sau để không dồn yêu cầu khi mạng chậm. */
export function startPolling(task, ms) {
  let active = true
  let timer
  const run = async () => {
    await task(() => active)
    if (active) timer = setTimeout(run, ms)
  }
  run()
  return () => { active = false; clearTimeout(timer) }
}
