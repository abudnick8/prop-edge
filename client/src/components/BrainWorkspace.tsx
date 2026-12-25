import type { ComponentType } from "react";
import { ArrowLeft } from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/context/AuthContext";
import { available, type Flag, type WorkspaceSlug } from "@/lib/brainDirectory";

type Props = {
  slug: string;
  flags: Flag[] | null;
  pages: Record<WorkspaceSlug, ComponentType>;
};

export default function BrainWorkspace({ slug, flags, pages }: Props) {
  const { isOwner, isLoading } = useAuth();
  // Resolve from the visible directory, never index a component with raw URL input.
  const tool = flags && !isLoading && available(flags, isOwner).find(m => m.slug === slug);
  const Page = tool && pages[tool.slug];
  return <>
    <nav aria-label="Brain workspace" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-[#13233A] px-4 py-3 text-sm text-white">
      <Link className="inline-flex items-center gap-2 font-semibold hover:underline" href="/brain/tools">
        <ArrowLeft size={16} /> Brain tools
      </Link>
      {tool && <span className="border-l border-white/30 pl-3">{tool.name}</span>}
    </nav>
    {Page ? <Page key={slug} /> : <p role="status">
      {!flags || isLoading ? "Waiting for feature access settings." : "This tool is unavailable."}
    </p>}
  </>;
}
