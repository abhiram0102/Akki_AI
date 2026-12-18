import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { ArrowLeft, ArrowUpRight, Bot, CheckCircle2, Wrench } from "lucide-react";
import { Link } from "wouter";

const labels = {
  knowledge_base: "My documents",
  calculate: "Calculator",
  text_stats: "Text statistics",
  json_summary: "JSON structure",
};
const label = (key) => labels[key] || key;

export default function AgentsPage() {
  const [selected, select] = useState("planner");
  const [question, setQuestion] = useState("");
  const { data: agents = [], isLoading, isError } = useQuery({ queryKey: ["/api/agents"] });
  const current = agents.find((agent) => agent.id === selected) || agents[0];
  const run = useMutation({
    mutationFn: async (body) => {
      const response = await apiRequest("POST", "/api/protected/chat/message", body);
      return (await response.json()).assistantMessage;
    },
    retry: false,
  });
  return (
    <main className="h-screen overflow-y-auto bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-6xl px-5 py-8 sm:px-10">
        <Link href="/" className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white">
          <ArrowLeft size={15} /> Back to AKKI
        </Link>
        <h1 className="mt-7 text-3xl font-semibold tracking-tight">Workflow agents</h1>
        <p className="mt-2 text-sm text-slate-400">Choose a role to see its permissions and run a task in a new session.</p>
        {isLoading && <p role="status">Loading agents…</p>}
        {isError && <p role="alert">Could not load agent permissions.</p>}
        {current && (
          <div className="mt-8 grid items-start gap-6 lg:grid-cols-[2fr_3fr]">
            <div className="grid grid-cols-2 gap-2">
              {agents.map((agent) => (
                <button key={agent.id} disabled={run.isPending} aria-pressed={current.id === agent.id}
                  onClick={() => { select(agent.id); setQuestion(""); run.reset(); }}
                  className={`rounded-xl border p-4 text-left transition-colors ${current.id === agent.id
                    ? "border-cyan-400 bg-cyan-400/10 text-cyan-200"
                    : "border-slate-800 bg-slate-900 hover:border-slate-600"}`}>
                  <Bot size={20} className="mb-4" />
                  <strong className="block text-sm">{agent.name}</strong>
                  <span className="text-xs text-slate-400">{agent.capabilities.length} tools</span>
                </button>
              ))}
            </div>
            <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
              <h2 className="text-xl font-semibold">{current.name}</h2>
              <p className="mt-1 text-sm text-slate-300">{current.role}</p>
              <div className="my-5 flex flex-wrap gap-2">
                {current.capabilities.map((key) => (
                  <span key={key} className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-3 py-2 text-xs">
                    <Wrench size={13} /> {label(key)}
                  </span>
                ))}
              </div>
              <form onSubmit={(event) => {
                event.preventDefault();
                if (!run.isPending && question.trim()) run.mutate({ content: question.trim(), agent: current.id });
              }}>
                <label className="text-sm font-medium" htmlFor="task">Your task</label>
                <textarea id="task" rows={4} required maxLength={8000} disabled={run.isPending}
                  className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm"
                  value={question} placeholder={current.example} onChange={(e) => setQuestion(e.target.value)} />
                <div className="mt-3 flex items-center justify-between gap-2">
                  <button type="button" disabled={run.isPending} className="text-sm text-cyan-300"
                    onClick={() => setQuestion(current.example)}>Use example</button>
                  <button disabled={run.isPending || !question.trim()}
                    className="inline-flex items-center gap-2 rounded-lg bg-cyan-300 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50">
                    {run.isPending ? "Running…" : "Run task"} <ArrowUpRight size={16} />
                  </button>
                </div>
              </form>
              <p className="mt-4 text-xs text-slate-400">Up to {current.maxCalls} tool calls per turn. The model may answer directly.</p>
              {run.isError && <p role="alert" className="mt-4 text-amber-300">Request failed. Check your sign-in and connection.</p>}
              {run.data && <div aria-live="polite" className="mt-6 border-t border-slate-700 pt-5">
                <h3 className="font-medium">{run.data.agentName}</h3>
                <div className="my-3 whitespace-pre-wrap break-words text-sm">{run.data.content}</div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Tool activity</h4>
                {!run.data.toolCalls?.length && <p className="mt-2 text-sm">No tools ran.</p>}
                {run.data.toolCalls?.map((call, i) => (
                  <div key={i} className="mt-2 flex items-center gap-2 text-sm">
                    {call.status === "success" && <CheckCircle2 size={14} className="text-emerald-400" />}
                    {label(call.tool)} · {call.status} · {call.durationMs} ms
                  </div>
                ))}
              </div>}
            </section>
          </div>
        )}
      </div>
    </main>
  );
}
