import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { Loader2Icon } from "lucide-react"

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  const { t: tr } = useTranslation()
  return (
    <Loader2Icon data-slot="spinner" role="status" aria-label={tr("shadsnui:loading")} className={cn("size-4 animate-spin", className)} {...props} />
  )
}

export { Spinner }
