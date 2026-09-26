import { useEffect, useRef } from 'react'
import { Button } from '../../components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/card'

type StudioNotFoundProps = {
  onGoHome: () => void
}

export function StudioNotFound(props: StudioNotFoundProps) {
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  return (
    <main className="studio-stage flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>
            <h1 ref={headingRef} tabIndex={-1} className="outline-none">
              This page doesn't exist in Studio
            </h1>
          </CardTitle>
          <CardDescription>
            The link may be out of date, or the Specification or Test run it
            pointed to was removed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button type="button" onClick={props.onGoHome}>
            Go to Specifications
          </Button>
        </CardContent>
      </Card>
    </main>
  )
}
