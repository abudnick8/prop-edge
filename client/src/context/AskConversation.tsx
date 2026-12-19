import { createContext, useContext, useState, type ReactNode } from "react";
import { apiRequest } from "@/lib/queryClient";
import { useHashLocation } from "wouter/use-hash-location";

export interface RelatedBet {
  id: string;
  title: string;
  sport: string;
  betType: string;
  playerName: string | null;
  homeTeam: string | null;
  awayTeam: string | null;
  confidenceScore: number | null;
  riskLevel: string | null;
  line: number | null;
  overOdds: number | null;
  underOdds: number | null;
  recommendedAllocation: number | null;
  keyFactors: string[];
  gameTime: string | null;
  similarityReason?: string;
}

interface HistoryItem {
  q: string;
  a: string;
  relatedBets: RelatedBet[];
}

function useConversationState() {
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [question, setQuestion] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || isLoading) return;
    setQuestion("");
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiRequest("POST", "/api/ask", { question: trimmed });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setHistory(prev => [...prev, { q: trimmed, a: data.answer, relatedBets: data.relatedBets ?? [] }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to get analysis");
    } finally {
      setIsLoading(false);
    }
  };
  return { history, setHistory, question, setQuestion, error, setError, isLoading, submit };
}

const Conversation = createContext<ReturnType<typeof useConversationState> | null>(null);

export function AskConversation({ children }: { children: ReactNode }) {
  const state = useConversationState();
  return <Conversation.Provider value={state}>{children}</Conversation.Provider>;
}

export function useConversation() {
  const state = useContext(Conversation);
  const [path] = useHashLocation();
  if (!state) throw new Error("Missing AskConversation");
  const prompt = path.startsWith("/endzone") || path === "/fantasy"
    ? "Which NFL matchups favor a PPR starter this week?"
    : path === "/line-movement" ? "Which lines moved most today?"
    : "Which of today's picks have the most supporting evidence?";
  return { ...state, examples: [prompt, "Which props have an edge at current odds?", "Which bets should I pass on?"] };
}
