import { Circle } from 'lucide-react'

interface Props {
  message: string
  color?:  'green' | 'yellow' | 'red'
}

const colors = {
  green:  'text-success',
  yellow: 'text-warn',
  red:    'text-danger',
}

export default function StatusBar({ message, color = 'green' }: Props) {
  return (
    <div className="flex items-center gap-2 min-w-0">
      <Circle size={7} fill="currentColor" className={`${colors[color]} animate-pulse-dot shrink-0`} />
      <span className="text-[11px] text-muted min-w-0 truncate" title={message}>{message}</span>
    </div>
  )
}
