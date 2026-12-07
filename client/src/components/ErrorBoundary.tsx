import { Component } from "react"
import type { ReactNode } from "react"
import { AlertTriangle } from "lucide-react"
import NexusButton from "./ui/NexusButton"
import Card from "./ui/Card"

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("Error boundary caught error:", error, errorInfo)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen items-center justify-center bg-nexus-bg p-4">
          <Card className="max-w-sm w-full p-6 text-center">
            <div className="mx-auto mb-3 w-10 h-10 rounded-lg bg-nexus-danger/10 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5 text-nexus-danger" />
            </div>
            <h2 className="mb-1.5 text-[15px] font-semibold text-nexus-text">
              Something went wrong
            </h2>
            <p className="mb-5 text-[13px] text-nexus-muted">
              {this.state.error?.message || "An unexpected error occurred"}
            </p>
            <NexusButton onClick={() => window.location.reload()}>
              Reload Page
            </NexusButton>
          </Card>
        </div>
      )
    }

    return this.props.children
  }
}
