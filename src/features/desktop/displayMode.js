// アプリモード（Edge の --app で開いた専用ウィンドウ）で表示されているかの判定

import { useEffect, useState } from 'preact/hooks';

const QUERY = '(display-mode: standalone)';

export function isAppWindow() {
  return typeof matchMedia === 'function' && matchMedia(QUERY).matches;
}

export function useIsAppWindow() {
  const [value, setValue] = useState(isAppWindow);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return undefined;
    const media = matchMedia(QUERY);
    const onChange = () => setValue(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return value;
}

export function isMacPlatform() {
  const platform = navigator.userAgentData?.platform ?? navigator.platform ?? '';
  return /mac/i.test(platform);
}
