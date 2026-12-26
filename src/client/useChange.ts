import { useEffect, useEffectEvent, useRef } from 'react';

// 入力が決まったとき（ブラウザーの change）に動かす。
// React の onChange は、数字を打っている途中や、色を選んでいる途中でも動いてしまう
export function useChange(fn: (input: HTMLInputElement) => void) {
  const ref = useRef<HTMLInputElement>(null);
  const onChange = useEffectEvent(fn);
  useEffect(() => {
    const input = ref.current!;
    const listen = () => onChange(input);
    input.addEventListener('change', listen);
    return () => input.removeEventListener('change', listen);
  }, []);
  return ref;
}
