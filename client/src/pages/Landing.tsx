import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import logo from "../assets/logo.svg"
import {
  ArrowRight,
  Brain,
  Zap,
  Search,
  Users,
  Network,
  Lock,
  ChevronDown,
  Github,
  Shield,
  CheckCircle2,
  Sun,
  Moon,
  Bot,
  Hash,
} from "lucide-react"
import NexusButton from "../components/ui/NexusButton"
import NexusBadge from "../components/ui/NexusBadge"
import NexusAvatar from "../components/ui/NexusAvatar"
import IconButton from "../components/ui/IconButton"
import { useThemeStore } from "../stores/themeStore"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"

gsap.registerPlugin(ScrollTrigger)

const SCENARIOS = [
  {
    channel: "engineering",
    users: [
      {
        name: "Alex",
        time: "10:35 AM",
        text: "Hey team, looking at the Q3 roadmap, we need to finalize the migration phases today.",
      },
      {
        name: "Sarah",
        time: "10:38 AM",
        text: "Agreed. I finished the pre-migration audit yesterday. The data sync is the next big hurdle we have to plan for.",
      },
      {
        name: "David",
        time: "10:41 AM",
        text: "Should we do a staged rollout or a full cutover? I remember we talked about this in the architecture channel.",
      },
      {
        name: "Alex",
        time: "10:42 AM",
        text: "@Nexus can you summarize our discussions on staged vs cutover from #architecture, and draft a migration plan based on Sarah's audit?",
      },
    ],
    aiResponse:
      "I've reviewed the #architecture channel and Sarah's recent audit. The team heavily favored a **staged rollout** due to legacy database constraints.\n\nHere is a draft of the Q3 Migration Plan:\n- **Phase 1**: Pre-migration audit (Completed by Sarah)\n- **Phase 2**: Data sync staging (Target: Friday)\n- **Phase 3**: Staged Rollout - 10% traffic redirection\n- **Phase 4**: Full Cutover - Scheduled for maintenance window.",
    sources: "2 Sources",
  },
  {
    channel: "incidents",
    users: [
      { name: "Ops", time: "2:14 PM", text: "Production database CPU is spiking to 100%." },
      { name: "Backend", time: "2:15 PM", text: "Is it the indexing job again?" },
      {
        name: "Ops",
        time: "2:16 PM",
        text: "@Nexus check DataDog logs for the last 15 mins and identify the slow queries causing the CPU spike.",
      },
    ],
    aiResponse:
      "I analyzed the DataDog logs. The spike is caused by 3 slow queries originating from the `analytics_worker` service.\n\nThey are missing an index and performing full table scans on `events`:\n\n`SELECT * FROM events WHERE type = 'pageview' AND user_id IS NULL;`\n\nI recommend applying the index from PR #442 to resolve this.",
    sources: "DataDog · GitHub",
  },
  {
    channel: "product",
    users: [
      { name: "Product", time: "9:00 AM", text: "We need to figure out our Q4 objectives." },
      {
        name: "Design",
        time: "9:12 AM",
        text: "I think user onboarding is the biggest dropoff point.",
      },
      {
        name: "Product",
        time: "9:15 AM",
        text: "@Nexus synthesize customer feedback from last month regarding onboarding and draft 3 potential OKRs.",
      },
    ],
    aiResponse:
      "Based on 142 Intercom conversations and 3 user interviews, the main friction is the setup wizard.\n\n**Draft OKRs for Q4:**\n1. **Increase Activation:** Improve day-1 setup completion from 40% to 65%.\n2. **Reduce Time-to-Value:** Cut average onboarding time to under 3 minutes.\n3. **User Education:** Launch interactive tooltip walkthroughs for core features.",
    sources: "Intercom · Dovetail",
  },
  {
    channel: "sales",
    users: [
      { name: "Sales", time: "11:20 AM", text: "I have a closing call with Acme Corp tomorrow." },
      {
        name: "Solutions",
        time: "11:22 AM",
        text: "They had some strict security requirements last time.",
      },
      {
        name: "Sales",
        time: "11:24 AM",
        text: "@Nexus pull up Acme Corp's last 3 Gong transcripts and summarize their primary security blockers.",
      },
    ],
    aiResponse:
      "I reviewed the 3 most recent Gong transcripts with Acme Corp.\n\nTheir primary security blockers are:\n1. **Data Residency:** They require EU data centers.\n2. **Compliance:** SOC2 Type II report is mandatory before signing.\n3. **SSO:** They need SAML integration with Okta for all users.\n\nWe currently support all three. I've attached our SOC2 report to this thread.",
    sources: "Gong · Salesforce",
  },
  {
    channel: "frontend",
    users: [
      { name: "Frontend", time: "4:30 PM", text: "The new dashboard is rendering very slowly on mobile." },
      { name: "QA", time: "4:35 PM", text: "Yeah, getting 12fps when scrolling the lists." },
      {
        name: "Frontend",
        time: "4:38 PM",
        text: "@Nexus analyze the React performance profiles attached and suggest rendering optimizations.",
      },
    ],
    aiResponse:
      "I've analyzed the React performance profiles.\n\nThe bottleneck is the `DataGrid` component re-rendering on every scroll event because `selectedRowIds` is mutating.\n\n**Suggestions:**\n1. Wrap `DataGrid` in `React.memo`.\n2. Use `useMemo` for the `columns` array.\n3. Implement virtualization using `@tanstack/react-virtual` for the list container.",
    sources: "React Profiler",
  },
]

function AnimatedChatMockup() {
  const [scenarioIndex, setScenarioIndex] = useState(0)
  const [step, setStep] = useState(0)
  const [aiText, setAiText] = useState("")
  const [isVisible, setIsVisible] = useState(true)
  const scrollRef = useRef<HTMLDivElement>(null)
  const mockupRef = useRef<HTMLDivElement>(null)

  const scenario = SCENARIOS[scenarioIndex]

  useEffect(() => {
    if (!mockupRef.current) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsVisible(entry.isIntersecting)
      },
      { threshold: 0.1 }
    )
    observer.observe(mockupRef.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })
    }
  }, [step, aiText, scenarioIndex])

  useEffect(() => {
    let isSubscribed = true
    const runSequence = async () => {
      while (isSubscribed) {
        for (let sIndex = 0; sIndex < SCENARIOS.length; sIndex++) {
          if (!isSubscribed) break

          if (!isVisible) {
            await new Promise((r) => setTimeout(r, 600))
            if (!isSubscribed) break
          }

          setScenarioIndex(sIndex)
          const currentScenario = SCENARIOS[sIndex]

          setStep(0)
          setAiText("")
          await new Promise((r) => setTimeout(r, 800))
          if (!isSubscribed) break

          for (let i = 1; i < currentScenario.users.length; i++) {
            setStep(i)
            await new Promise((r) => setTimeout(r, 1200))
            if (!isSubscribed) break
          }

          if (!isSubscribed) break

          const thinkingStep = currentScenario.users.length
          setStep(thinkingStep)
          await new Promise((r) => setTimeout(r, 800))
          if (!isSubscribed) break

          const streamingStep = thinkingStep + 1
          setStep(streamingStep)
          for (let i = 1; i <= currentScenario.aiResponse.length; i += 4) {
            if (!isSubscribed) break
            setAiText(currentScenario.aiResponse.slice(0, i))
            await new Promise((r) => setTimeout(r, 18))
          }
          if (isSubscribed) setAiText(currentScenario.aiResponse)

          const doneStep = streamingStep + 1
          setStep(doneStep)
          await new Promise((r) => setTimeout(r, 5000))
        }
      }
    }

    runSequence()
    return () => {
      isSubscribed = false
    }
  }, [isVisible])

  const renderText = (text: string) => {
    return text.split("\n").map((line, i) => (
      <span key={i} className="block min-h-[1.2em]">
        {line.split(/(\*\*.*?\*\*|`.*?`)/g).map((part, j) => {
          if (part.startsWith("**") && part.endsWith("**")) {
            return (
              <strong key={j} className="text-nexus-text font-semibold">
                {part.slice(2, -2)}
              </strong>
            )
          }
          if (part.startsWith("`") && part.endsWith("`")) {
            return (
              <code
                key={j}
                className="text-nexus-text bg-nexus-surface border border-nexus-border/60 px-1 py-px rounded text-[12.5px] font-mono"
              >
                {part.slice(1, -1)}
              </code>
            )
          }
          return part
        })}
      </span>
    ))
  }

  const renderUserText = (text: string) => {
    if (text.includes("@Nexus")) {
      const parts = text.split("@Nexus")
      return (
        <span>
          {parts[0]}
          <span className="text-nexus-accent bg-nexus-primary/10 px-1 py-0.5 rounded font-medium">
            @Nexus
          </span>
          {parts.slice(1).join("@Nexus")}
        </span>
      )
    }
    return text
  }

  return (
    <div
      ref={mockupRef}
      className="w-full md:w-1/2 h-[450px] bg-nexus-card border border-nexus-border rounded-lg shadow-popover flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="h-10 border-b border-nexus-border flex items-center px-4 gap-1.5 bg-nexus-sidebar shrink-0">
        <Hash className="w-3.5 h-3.5 text-nexus-muted" />
        <span className="font-medium text-[13px] text-nexus-text">{scenario.channel}</span>
      </div>

      {/* Chat Body */}
      <div
        ref={scrollRef}
        className="flex-1 p-4 flex flex-col gap-3 overflow-y-auto scrollbar-thin bg-nexus-bg"
      >
        {scenario.users.map(
          (user, idx) =>
            step >= idx && (
              <div
                key={`${scenarioIndex}-${idx}`}
                className="flex gap-3 items-start px-2 py-1 hover:bg-nexus-hover/40 rounded-md transition-colors"
              >
                <NexusAvatar name={user.name} size="sm" className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-semibold text-nexus-text">{user.name}</span>
                    <span className="text-xs text-nexus-muted tabular-nums">{user.time}</span>
                  </div>
                  <div className="text-[13.5px] text-nexus-text leading-[21px] mt-0.5">
                    {renderUserText(user.text)}
                  </div>
                </div>
              </div>
            )
        )}

        {/* AI Typing Indicator */}
        {step === scenario.users.length && (
          <div className="flex items-center gap-2 px-2 py-1 text-xs text-nexus-muted">
            <span className="inline-flex items-center gap-1" aria-hidden="true">
              <span
                className="w-1 h-1 bg-nexus-muted rounded-full animate-bounce"
                style={{ animationDelay: "0ms" }}
              />
              <span
                className="w-1 h-1 bg-nexus-muted rounded-full animate-bounce"
                style={{ animationDelay: "120ms" }}
              />
              <span
                className="w-1 h-1 bg-nexus-muted rounded-full animate-bounce"
                style={{ animationDelay: "240ms" }}
              />
            </span>
            <span>Nexus AI is thinking…</span>
          </div>
        )}

        {/* AI message streaming/complete */}
        {step >= scenario.users.length + 1 && (
          <div className="flex gap-3 items-start px-2 py-1.5 hover:bg-nexus-hover/40 rounded-md transition-colors">
            <div className="w-7 h-7 rounded-md bg-nexus-primary text-white flex items-center justify-center shrink-0 mt-0.5">
              <Bot className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-nexus-text">Nexus AI</span>
                <NexusBadge variant="outline">AI</NexusBadge>
                <span className="text-xs text-nexus-muted">Just now</span>
              </div>
              <div className="text-[13.5px] text-nexus-text leading-[21px] space-y-1">
                {renderText(aiText)}

                {step === scenario.users.length + 2 && (
                  <div className="flex gap-2 pt-2">
                    <NexusBadge variant="outline">{scenario.sources}</NexusBadge>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default function Landing() {
  const navigate = useNavigate()
  const headerRef = useRef<HTMLElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const { resolvedTheme, toggleTheme } = useThemeStore()

  useEffect(() => {
    document.title = "Nexus Chat — Seamless Communication for Modern Teams"

    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (prefersReduced) return

    const ctx = gsap.context(() => {
      const heroTl = gsap.timeline({ defaults: { ease: "power2.out" } })
      heroTl
        .fromTo(".hero-badge", { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.25 }, 0)
        .fromTo(".hero-headline", { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.28 }, 0.05)
        .fromTo(".hero-sub", { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.25 }, 0.1)
        .fromTo(".hero-cta", { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.25 }, 0.15)
        .fromTo(".hero-mockup", { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.3 }, 0.2)
        .fromTo(".scroll-cue", { opacity: 0 }, { opacity: 1, duration: 0.2 }, 0.3)

      ScrollTrigger.create({
        start: "top -50",
        onUpdate: (self) => {
          if (headerRef.current) {
            const isScrolled = self.progress > 0
            headerRef.current.classList.toggle("header-scrolled", isScrolled)
          }
        },
      })

      const animateElements = document.querySelectorAll(".animate-on-scroll")
      animateElements.forEach((el) => {
        gsap.fromTo(
          el,
          { opacity: 0, y: 8 },
          {
            opacity: 1,
            y: 0,
            duration: 0.28,
            ease: "power2.out",
            scrollTrigger: {
              trigger: el,
              start: "top 88%",
              once: true,
            },
          }
        )
      })

      const groups = document.querySelectorAll(".animate-on-scroll-group")
      groups.forEach((group) => {
        const children = group.children
        gsap.fromTo(
          children,
          { opacity: 0, y: 8 },
          {
            opacity: 1,
            y: 0,
            duration: 0.25,
            stagger: 0.05,
            ease: "power2.out",
            scrollTrigger: {
              trigger: group,
              start: "top 88%",
              once: true,
            },
          }
        )
      })
    }, containerRef)

    return () => ctx.revert()
  }, [])

  const features = [
    {
      icon: Brain,
      title: "It actually remembers things",
      desc: "Had a discussion about the migration plan 3 weeks ago? Nexus indexed it. Ask and it'll pull up exactly what was decided, with context.",
    },
    {
      icon: Zap,
      title: "Fast enough to not be annoying",
      desc: "Responses come back in under a second. We use Groq for inference — it's genuinely fast, not 'fast for AI' fast.",
    },
    {
      icon: Search,
      title: "Search by what you meant",
      desc: "Forget keyword searches. Type 'that thing about the API rate limits' and Nexus finds the right conversation.",
    },
    {
      icon: Users,
      title: "Your space + team spaces",
      desc: "A personal workspace where you can think out loud with AI. Shared groups where the whole team collaborates. Both have full context.",
    },
    {
      icon: Network,
      title: "Not just another chatbot",
      desc: "Nexus uses RAG to ground every response in your actual conversations. It doesn't make things up — it references what your team actually said.",
    },
    {
      icon: Lock,
      title: "Self-host it if you want",
      desc: "JWT auth, role-based access, full Docker support. Run it on your own servers or let us handle it. Your call.",
    },
  ]

  const techStack = [
    "React 19",
    "TypeScript",
    "Go",
    "Elixir / Phoenix",
    "Python",
    "PostgreSQL",
    "Redis",
    "Qdrant",
    "gRPC",
    "Docker",
  ]

  return (
    <div
      ref={containerRef}
      className="min-h-screen bg-nexus-bg text-nexus-text font-sans relative isolate overflow-x-hidden transition-colors duration-150"
    >
      {/* Header */}
      <header
        ref={headerRef}
        className="fixed top-0 left-0 right-0 z-50 px-6 md:px-8 h-14 flex items-center justify-between border-b border-transparent transition-colors duration-150 [&.header-scrolled]:bg-nexus-bg/90 [&.header-scrolled]:border-nexus-border [&.header-scrolled]:backdrop-blur"
      >
        <div className="flex items-center gap-2.5">
          <img
            src={logo}
            alt="Nexus Chat"
            width="28"
            height="28"
            className="h-7 w-7 rounded-md bg-nexus-primary p-1"
          />
          <span className="font-semibold text-[15px] text-nexus-text">Nexus</span>
        </div>
        <div className="flex items-center gap-2">
          <IconButton
            label={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} mode`}
            onClick={toggleTheme}
          >
            {resolvedTheme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </IconButton>
          <NexusButton variant="ghost" size="md" onClick={() => navigate("/login")}>
            Login
          </NexusButton>
          <NexusButton size="md" onClick={() => navigate("/signup")}>
            Get Started
          </NexusButton>
        </div>
      </header>

      {/* Hero */}
      <main id="main-content" tabIndex={-1} className="relative z-10 flex flex-col items-center pt-28 pb-20 px-4 focus:outline-none">
        <div className="max-w-3xl mx-auto text-center space-y-6">
          <div className="hero-badge">
            <NexusBadge variant="outline">Open Source · Free to Use</NexusBadge>
          </div>

          <h1 className="hero-headline text-4xl md:text-5xl font-semibold tracking-tight leading-[1.12] text-nexus-text">
            Team chat where the AI{" "}
            <span className="text-nexus-muted block">actually remembers stuff</span>
          </h1>

          <p className="hero-sub text-base md:text-lg text-nexus-muted max-w-xl mx-auto leading-relaxed">
            Nexus is a workspace where your conversations aren't just stored — they're understood.
            The AI reads the room, remembers past discussions, and jumps in when it has something useful.
          </p>

          <div className="hero-cta flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <NexusButton size="lg" onClick={() => navigate("/signup")}>
              Try it out <ArrowRight className="w-4 h-4" />
            </NexusButton>
            <NexusButton variant="secondary" size="lg" onClick={() => navigate("/login")}>
              I have an account
            </NexusButton>
          </div>
        </div>

        {/* Hero Mockup */}
        <div className="hero-mockup mt-14 w-full max-w-4xl mx-auto">
          <div className="rounded-lg border border-nexus-border bg-nexus-card shadow-modal overflow-hidden">
            <div className="h-10 bg-nexus-sidebar border-b border-nexus-border flex items-center justify-between px-4">
              <div className="flex items-center gap-1.5 text-xs font-medium text-nexus-text">
                <Hash className="w-3.5 h-3.5 text-nexus-muted" />
                <span>engineering</span>
              </div>
              <span className="text-xs text-nexus-muted font-mono">nexus.chat/workspace</span>
            </div>
            <div className="p-6 space-y-4 bg-nexus-bg">
              <div className="flex gap-3 items-start">
                <NexusAvatar name="Alex" size="md" />
                <div className="space-y-2 flex-1 pt-0.5">
                  <div className="h-3 w-24 bg-nexus-surface rounded" />
                  <div className="h-3 w-72 max-w-full bg-nexus-surface rounded" />
                </div>
              </div>
              <div className="flex gap-3 items-start">
                <NexusAvatar name="Sarah" size="md" />
                <div className="space-y-2 flex-1 pt-0.5">
                  <div className="h-3 w-20 bg-nexus-surface rounded" />
                  <div className="h-3 w-80 max-w-full bg-nexus-surface rounded" />
                </div>
              </div>
              <div className="flex gap-3 items-start">
                <div className="w-9 h-9 rounded-md bg-nexus-primary text-white flex items-center justify-center shrink-0">
                  <Bot className="w-[18px] h-[18px]" />
                </div>
                <div className="space-y-2 flex-1 pt-0.5">
                  <div className="flex items-center gap-2">
                    <div className="h-3 w-20 bg-nexus-surface rounded" />
                    <NexusBadge variant="outline">AI</NexusBadge>
                  </div>
                  <div className="h-3 w-full max-w-md bg-nexus-surface rounded" />
                  <div className="h-3 w-5/6 max-w-sm bg-nexus-surface rounded" />
                </div>
              </div>
            </div>
            <div className="h-12 bg-nexus-sidebar border-t border-nexus-border flex items-center px-4 gap-3">
              <div className="flex-1 h-8 rounded-md bg-nexus-input border border-nexus-border" />
              <div className="w-8 h-8 rounded-md bg-nexus-primary" />
            </div>
          </div>
        </div>

        <div className="scroll-cue mt-10 flex flex-col items-center gap-1.5 text-nexus-muted">
          <span className="text-xs">Scroll to explore</span>
          <ChevronDown className="w-4 h-4" />
        </div>
      </main>

      {/* 1. BUILT WITH BAR */}
      <section className="w-full border-y border-nexus-border bg-nexus-card py-6 relative z-10 animate-on-scroll">
        <div className="max-w-6xl mx-auto px-6 flex flex-col md:flex-row items-center justify-center gap-4 md:gap-10">
          <span className="text-xs font-medium text-nexus-muted">Built with</span>
          <div className="flex flex-wrap justify-center gap-5 md:gap-8 text-nexus-text font-medium text-sm">
            <span>React + TypeScript</span>
            <span className="text-nexus-border">·</span>
            <span>Go</span>
            <span className="text-nexus-border">·</span>
            <span>Elixir / Phoenix</span>
            <span className="text-nexus-border">·</span>
            <span>PostgreSQL + Redis</span>
            <span className="text-nexus-border">·</span>
            <span>Hybrid RAG (Qdrant)</span>
          </div>
        </div>
      </section>

      {/* 2. FEATURES SECTION */}
      <section className="py-20 max-w-6xl mx-auto px-6 relative z-10">
        <div className="text-center mb-14 animate-on-scroll">
          <h2 className="text-2xl md:text-4xl font-semibold text-nexus-text tracking-tight mb-3">
            What makes it different
          </h2>
          <p className="text-nexus-muted text-base md:text-lg max-w-2xl mx-auto">
            Most AI chat tools forget everything the moment you close the tab. Nexus doesn't.
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5 animate-on-scroll-group">
          {features.map((f, i) => (
            <div
              key={i}
              className="bg-nexus-card border border-nexus-border rounded-lg p-6 hover:border-nexus-muted/50 transition-colors"
            >
              <div className="w-9 h-9 bg-nexus-surface border border-nexus-border rounded-md flex items-center justify-center mb-4">
                <f.icon className="w-4 h-4 text-nexus-text" />
              </div>
              <h3 className="text-base font-semibold text-nexus-text mb-2">{f.title}</h3>
              <p className="text-sm text-nexus-muted leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 3. HOW IT WORKS */}
      <section className="py-20 max-w-6xl mx-auto px-6 relative z-10 border-t border-nexus-border">
        <div className="text-center mb-16 animate-on-scroll">
          <h2 className="text-2xl md:text-3xl font-semibold text-nexus-text tracking-tight">
            Here's what happens when you @mention Nexus
          </h2>
        </div>

        <div className="relative animate-on-scroll">
          <div className="hidden md:block absolute top-5 left-12 right-12 h-px bg-nexus-border" />
          <div className="grid md:grid-cols-4 gap-8 md:gap-6 animate-on-scroll-group">
            {[
              { title: "You type a message", desc: "In any channel, group, or your personal space" },
              {
                title: "Context is pulled",
                desc: "Nexus searches past conversations for anything relevant",
              },
              {
                title: "AI writes a response",
                desc: "Grounded in what your team actually discussed, not hallucinated",
              },
              {
                title: "Shows up instantly",
                desc: "Streamed into the chat in real-time via WebSockets",
              },
            ].map((step, i) => (
              <div key={i} className="relative flex flex-col items-center text-center">
                <div className="w-10 h-10 rounded-full bg-nexus-card border border-nexus-border text-nexus-text flex items-center justify-center font-semibold text-sm mb-4 z-10 tabular-nums">
                  {i + 1}
                </div>
                <h4 className="text-sm font-semibold text-nexus-text mb-1.5">{step.title}</h4>
                <p className="text-nexus-muted text-[13px]">{step.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 4. SPLIT FEATURE HIGHLIGHT */}
      <section className="py-20 max-w-6xl mx-auto px-6 relative z-10 space-y-24">
        {/* Row 1 — Searchable Memory */}
        <div className="flex flex-col md:flex-row items-center gap-10 md:gap-16 animate-on-scroll">
          <AnimatedChatMockup />
          <div className="w-full md:w-1/2 space-y-4">
            <h2 className="text-2xl md:text-3xl font-semibold text-nexus-text tracking-tight">
              "Wait, didn't we talk about this already?"
            </h2>
            <p className="text-nexus-muted text-base leading-relaxed">
              Yeah, you did. Three weeks ago in #engineering. Nexus found it.
              It searches across all your channels and pulls up the actual discussion — not a summary, the real thing.
            </p>
            <button
              type="button"
              onClick={() => navigate("/signup")}
              className="text-nexus-accent text-sm font-medium inline-flex items-center gap-1.5 hover:underline"
            >
              Try it out <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Row 2 — Enterprise Security */}
        <div className="flex flex-col md:flex-row-reverse items-center gap-10 md:gap-16 animate-on-scroll">
          <div className="w-full md:w-1/2 aspect-video bg-nexus-card border border-nexus-border rounded-lg flex items-center justify-center">
            <div className="flex flex-col items-center gap-4">
              <div className="w-12 h-12 rounded-md bg-nexus-surface border border-nexus-border flex items-center justify-center">
                <Shield className="w-6 h-6 text-nexus-text" />
              </div>
              <div className="flex gap-2">
                {["SSO", "RBAC", "E2E"].map((tag) => (
                  <NexusBadge key={tag} variant="outline" className="font-mono">
                    {tag}
                  </NexusBadge>
                ))}
              </div>
            </div>
          </div>
          <div className="w-full md:w-1/2 space-y-4">
            <h2 className="text-2xl md:text-3xl font-semibold text-nexus-text tracking-tight">
              Your data stays yours. Seriously.
            </h2>
            <p className="text-nexus-muted text-base leading-relaxed">
              Nexus is open-source and fully self-hostable. Run it on your own servers,
              behind your own firewall. We built it with proper auth and access controls from the start — not bolted on later.
            </p>
            <ul className="space-y-2.5">
              {[
                "Self-host with Docker — takes about 5 minutes",
                "Role-based access per workspace and group",
                "JWT auth with secure session management",
              ].map((item, i) => (
                <li key={i} className="flex items-center gap-2.5 text-nexus-muted text-sm">
                  <CheckCircle2 className="w-4 h-4 text-nexus-accent shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* 5. TECH STACK */}
      <section className="py-16 w-full border-t border-nexus-border bg-nexus-card relative z-10 animate-on-scroll">
        <div className="max-w-6xl mx-auto px-6 text-center">
          <h3 className="text-sm text-nexus-muted font-medium mb-8">The stack under the hood</h3>
          <div className="flex flex-wrap justify-center gap-3 animate-on-scroll-group">
            {techStack.map((tech) => (
              <div
                key={tech}
                className="px-4 py-2 rounded-md border border-nexus-border text-nexus-muted font-mono text-xs bg-nexus-surface"
              >
                {tech}
              </div>
            ))}
          </div>
          <p className="text-nexus-muted text-xs mt-6">
            Fully Dockerized · Apache 2.0 Licensed · Contributions welcome
          </p>
        </div>
      </section>

      {/* 6. CTA SECTION */}
      <section className="py-20 max-w-5xl mx-auto px-6 relative z-10 animate-on-scroll">
        <div className="w-full rounded-lg border border-nexus-border bg-nexus-card p-10 md:p-16 text-center">
          <div className="max-w-2xl mx-auto space-y-6">
            <h2 className="text-3xl md:text-4xl font-semibold text-nexus-text tracking-tight">
              Want to give it a spin?
            </h2>
            <p className="text-nexus-muted text-base md:text-lg">
              It's free, open-source, and takes about 5 minutes to set up. No credit card, no sales calls.
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <NexusButton size="lg" onClick={() => navigate("/signup")}>
                Create an account <ArrowRight className="w-4 h-4" />
              </NexusButton>
              <a
                href="https://github.com/Rajat25022005/Nexus-chat"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="View source code on GitHub"
                className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-md border border-nexus-border bg-nexus-card hover:bg-nexus-hover text-nexus-text text-sm font-medium transition-colors"
              >
                <Github className="w-4 h-4" /> Check out the repo
              </a>
            </div>

            <p className="text-xs text-nexus-muted pt-2">
              Apache 2.0 Licensed · Self-hostable · PRs welcome
            </p>
          </div>
        </div>
      </section>

      {/* 7. FOOTER */}
      <footer className="border-t border-nexus-border bg-nexus-sidebar pt-16 pb-10 px-6 relative z-10">
        <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-4 gap-10 mb-12">
          <div className="col-span-1">
            <div className="flex items-center gap-2.5 mb-3">
              <img
                src={logo}
                alt="Nexus Chat logo"
                width="28"
                height="28"
                className="h-7 w-7 rounded-md bg-nexus-primary p-1"
              />
              <span className="font-semibold text-[15px] text-nexus-text">Nexus</span>
            </div>
            <p className="text-nexus-muted text-[13px]">
              Team chat with AI that actually pays attention.
            </p>
          </div>

          <div>
            <h4 className="text-nexus-text text-[13px] font-semibold mb-3">Product</h4>
            <ul className="space-y-2.5 text-[13px] text-nexus-muted">
              <li>
                <button
                  type="button"
                  onClick={() => navigate("/signup")}
                  className="hover:text-nexus-text transition-colors"
                >
                  Features
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigate("/login")}
                  className="hover:text-nexus-text transition-colors"
                >
                  Sign In
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigate("/signup")}
                  className="hover:text-nexus-text transition-colors"
                >
                  Get Started
                </button>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="text-nexus-text text-[13px] font-semibold mb-3">Resources</h4>
            <ul className="space-y-2.5 text-[13px] text-nexus-muted">
              <li>
                <a
                  href="https://github.com/Rajat25022005/Nexus-chat"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-nexus-text transition-colors"
                >
                  GitHub Repository
                </a>
              </li>
              <li>
                <a
                  href="https://github.com/Rajat25022005/Nexus-chat#readme"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-nexus-text transition-colors"
                >
                  Documentation
                </a>
              </li>
              <li>
                <a
                  href="https://github.com/Rajat25022005/Nexus-chat/releases"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-nexus-text transition-colors"
                >
                  Changelog
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="text-nexus-text text-[13px] font-semibold mb-3">About</h4>
            <ul className="space-y-2.5 text-[13px] text-nexus-muted">
              <li>
                <a
                  href="https://github.com/Rajat25022005/Nexus-chat/blob/master/LICENSE"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-nexus-text transition-colors"
                >
                  Apache 2.0 License
                </a>
              </li>
              <li>
                <a
                  href="https://github.com/Rajat25022005"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-nexus-text transition-colors"
                >
                  Creator
                </a>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigate("/signup")}
                  className="hover:text-nexus-text transition-colors"
                >
                  Contact
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="max-w-6xl mx-auto pt-6 border-t border-nexus-border flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-nexus-muted">
          <p>© 2026 Nexus · Apache 2.0 License</p>
          <p>Built with Go, Elixir, Python &amp; React</p>
        </div>
      </footer>
    </div>
  )
}
