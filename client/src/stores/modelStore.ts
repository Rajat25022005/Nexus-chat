import { create } from "zustand"
import { getAiModels, type AIModelOption } from "../api/billing"

const STORAGE_KEY = "nexus_ai_model"

const FALLBACK_MODELS: AIModelOption[] = [
  {
    id: "openai/gpt-oss-120b",
    name: "GPT-OSS 120B",
    provider: "Groq",
    badge: "Reasoning",
    description: "Flagship 120B reasoning model · best overall quality",
    context_window: "128K",
    default: true,
    available: true,
  },
  {
    id: "llama-3.3-70b-versatile",
    name: "Llama 3.3 70B",
    provider: "Groq",
    badge: "Balanced",
    description: "Fast, versatile general-purpose model",
    context_window: "128K",
    default: false,
    available: true,
  },
  {
    id: "llama-3.1-8b-instant",
    name: "Llama 3.1 8B Instant",
    provider: "Groq",
    badge: "Ultra-Fast",
    description: "Sub-second replies for quick questions",
    context_window: "128K",
    default: false,
    available: true,
  },
  {
    id: "qwen/qwen3-32b",
    name: "Qwen3 32B",
    provider: "Groq",
    badge: "Code",
    description: "Strong coding, debugging, and structured output",
    context_window: "128K",
    default: false,
    available: true,
  },
  {
    id: "auto",
    name: "Auto Route",
    provider: "Nexus Router",
    badge: "Smart",
    description: "Automatically picks the best available model with fallback",
    context_window: "128K",
    default: false,
    available: true,
  },
]

function readStoredModel(): string {
  if (typeof localStorage === "undefined") return "openai/gpt-oss-120b"
  return localStorage.getItem(STORAGE_KEY) || "openai/gpt-oss-120b"
}

interface ModelStoreState {
  selectedModel: string
  models: AIModelOption[]
  loaded: boolean
  setSelectedModel: (modelId: string) => void
  loadModels: () => Promise<void>
}

export const useModelStore = create<ModelStoreState>((set, get) => ({
  selectedModel: readStoredModel(),
  models: FALLBACK_MODELS,
  loaded: false,

  setSelectedModel: (modelId: string) => {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEY, modelId)
    }
    set({ selectedModel: modelId })
  },

  loadModels: async () => {
    if (get().loaded) return
    try {
      const data = await getAiModels()
      if (Array.isArray(data.models) && data.models.length > 0) {
        const current = get().selectedModel
        const stillExists = data.models.some((m) => m.id === current)
        const nextSelected = stillExists ? current : data.default_model || data.models[0].id
        if (!stillExists && typeof localStorage !== "undefined") {
          localStorage.setItem(STORAGE_KEY, nextSelected)
        }
        set({ models: data.models, selectedModel: nextSelected, loaded: true })
      } else {
        set({ loaded: true })
      }
    } catch {
      set({ loaded: true })
    }
  },
}))
