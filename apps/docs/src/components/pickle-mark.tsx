import Image from 'next/image'
import pickleMark from '../../../../assets/brand/pickle-spec-mark.png'

type PickleMarkProps = {
  height: number
  className?: string
}

// The Pickle Spec logo mark. Decorative: every placement sits next to the
// wordmark or a written label.
export function PickleMark({ height, className }: PickleMarkProps) {
  const width = Math.round((height * pickleMark.width) / pickleMark.height)
  return (
    <Image
      src={pickleMark}
      alt=""
      aria-hidden="true"
      width={width}
      height={height}
      className={className}
    />
  )
}
