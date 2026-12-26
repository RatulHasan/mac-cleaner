import { listen } from "@tauri-apps/api/event";
import { demoRemove } from "../lib/demo";
import { useEffect, useState } from "react";
import { api, type Item, type Outcome, type Plan } from "../lib/api";
import { tilde } from "../lib/format";
import { useApp } from "../lib/store";
import { Amount, Empty, Icon } from "../ui/bits";

type Phase =
  | { at: "loading" }
  | { at: "review"; plan: Plan }
  | { at: "removing"; plan: Plan; step: number; of: number; title: string }
  | { at: "done"; outcome: Outcome }
  | { at: "failed"; why: string };

const STATE: Record<Item["state"], string> = {
  planned: "",
  removed: "Removed",
  partly: "Partly removed",
  skipped: "Skipped",
  refused: "Not removed",
  failed: "Failed",
};

const SHOWN_PATHS = 6;

function ItemCard({ item, home, done }: { item: Item; home: string; done: boolean }) {
  const [all, setAll] = useState(false);
  const paths = all ? item.paths : item.paths.slice(0, SHOWN_PATHS);
  const blocked = item.state === "refused" || item.state === "skipped" || item.state === "failed";
  return (
    <article className="review-item">
      <header>
        <h3>{item.title}</h3>
        {done || blocked ? (
          <span className={`state state-${item.state}`}>{STATE[item.state]}</span>
        ) : (
          <span className={`how ${item.permanent ? "permanent" : ""}`}>{item.how}</span>
        )}
        {!(blocked && item.size === 0) && <Amount bytes={done ? item.freed + item.trashed : item.size} />}
      </header>
      {item.notes.length > 0 && (
        <div className="item-notes">
          {item.notes.map((n, i) => (
            <span key={i}>{n}</span>
          ))}
        </div>
      )}
      {paths.length > 0 && (
        <div className="paths selectable">
          {paths.map((p) => (
            <span key={p}>{tilde(p, home)}</span>
          ))}
          {item.paths.length > SHOWN_PATHS && !all && (
            <button className="link" style={{ justifySelf: "start", fontFamily: "var(--font)" }} onClick={() => setAll(true)}>
              Show all {item.paths.length} paths
            </button>
          )}
        </div>
      )}
    </article>
  );
}

/** Every removal passes through here. Only the last button removes anything. */
export function Review() {
  const request = useApp((s) => s.review);
  const home = useApp((s) => s.boot?.home ?? "");
  const [phase, setPhase] = useState<Phase>({ at: "loading" });
  // The Remove button only asks. Removal starts from the answer to that question.
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!request) return;
    let stale = false;
    api
      .plan(request)
      .then((plan) => !stale && setPhase({ at: "review", plan }))
      .catch((e) => !stale && setPhase({ at: "failed", why: String(e) }));
    return () => {
      stale = true;
    };
  }, [request]);

  useEffect(() => {
    const off = listen<[number, number, string]>("remove-progress", (e) => {
      setPhase((p) => (p.at === "removing" ? { ...p, step: e.payload[0], of: e.payload[1], title: e.payload[2] } : p));
    });
    return () => void off.then((f) => f());
  }, []);

  const close = () => {
    if (phase.at === "removing") return;
    if (phase.at === "done") useApp.getState().afterRemoval();
    useApp.setState({ overlay: null, review: null });
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (asking) setAsking(false);
      else close();
    };
    const menu = (e: Event) => {
      if ((e as CustomEvent<string>).detail === "back") close();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("app-menu", menu);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("app-menu", menu);
    };
  });

  const remove = async (plan: Plan) => {
    setAsking(false);
    setPhase({ at: "removing", plan, step: 0, of: plan.outcome.items.length, title: "" });
    try {
      setPhase({ at: "done", outcome: await api.execute(plan.token) });
    } catch (e) {
      setPhase({ at: "failed", why: String(e) });
    }
  };

  useEffect(() => {
    if (import.meta.env.DEV && demoRemove.pending && phase.at === "review" && !phase.plan.rehearsal) {
      demoRemove.pending = false;
      void remove(phase.plan);
    }
    if (import.meta.env.DEV && demoRemove.ask && phase.at === "review") {
      demoRemove.ask = false;
      setAsking(true);
    }
  });

  if (phase.at === "loading") {
    return (
      <section className="sheet" aria-label="Review" aria-busy>
        <div className="sheet-head" data-tauri-drag-region>
          <h1 data-tauri-drag-region>Checking each place…</h1>
        </div>
        <div className="sheet-body" />
        <div />
      </section>
    );
  }

  if (phase.at === "failed") {
    return (
      <section className="sheet" aria-label="Review">
        <div />
        <Empty icon="warn" title="Nothing was removed">
          <p>{phase.why}</p>
          <button className="btn" onClick={close}>
            Back
          </button>
        </Empty>
        <div />
      </section>
    );
  }

  if (phase.at === "done") {
    const o = phase.outcome;
    const left = o.items.filter((i) => i.state !== "removed");
    const nothing = o.freed + o.trashed === 0;
    return (
      <section className="sheet" aria-label="Result">
        <div className="sheet-head" data-tauri-drag-region>
          <h1 data-tauri-drag-region>
            {!nothing && (
              <span className="done-mark" aria-hidden>
                <Icon name="check" size={13} />
              </span>
            )}
            {nothing ? "Nothing was removed" : left.length === 0 ? "Done" : "Done, with some left"}
          </h1>
        </div>
        <div className="sheet-body">
          <div className="result" role="status">
            {o.freed === 0 && o.trashed > 0 ? (
              <div>
                <span className="eyebrow">Moved to the Trash</span>
                <Amount bytes={o.trashed} className="xl" />
                <p className="muted">
                  Put anything back from the Trash. The space is yours again once you empty it.
                </p>
              </div>
            ) : (
              <>
                <div>
                  <span className="eyebrow">Freed</span>
                  <Amount bytes={o.freed} className="xl" />
                </div>
                {o.trashed > 0 && (
                  <div>
                    <span className="eyebrow">In the Trash · frees up when you empty it</span>
                    <Amount bytes={o.trashed} className="big" />
                  </div>
                )}
              </>
            )}
          </div>
          <div className="review-list">
            {[...left, ...o.items.filter((i) => i.state === "removed")].map((item) => (
              <ItemCard key={item.id} item={item} home={home} done />
            ))}
          </div>
        </div>
        <div className="sheet-foot">
          <div className="grow muted">
            {left.length > 0 ? `${left.length} not fully removed. The reason is on each one.` : "Everything on the list was removed."}
          </div>
          <button className="btn primary large" autoFocus onClick={close}>
            Done
          </button>
        </div>
      </section>
    );
  }

  const { plan } = phase;
  const items = plan.outcome.items;
  const go = items.filter((i) => i.state === "planned");
  const stay = items.filter((i) => i.state !== "planned");
  const total = go.reduce((n, i) => n + i.size, 0);
  const forGood = go.filter((i) => i.permanent).reduce((n, i) => n + i.size, 0);
  const anyForGood = go.some((i) => i.permanent);
  const removing = phase.at === "removing";

  return (
    <section className="sheet" aria-label="Review">
      <div className="sheet-head" data-tauri-drag-region>
        <button className="ghost" onClick={close} disabled={removing}>
          <Icon name="back" /> Back
        </button>
        <h1 data-tauri-drag-region>Review before removing</h1>
      </div>
      <div className="sheet-body">
        <div className="review-sum">
          <span className="eyebrow">{plan.rehearsal ? "Would be removed" : "About to be removed"}</span>
          <Amount bytes={total} className="xl" />
          <div className="tags">
            <span className="tag">
              {go.length} {go.length === 1 ? "place" : "places"}
            </span>
            {total - forGood > 0 && (
              <span className="tag">
                <Icon name="trash" size={13} /> <Amount bytes={total - forGood} /> to the Trash
              </span>
            )}
            {forGood > 0 && (
              <span className="tag danger">
                <Icon name="warn" size={13} /> <Amount bytes={forGood} /> deleted for good
              </span>
            )}
          </div>
        </div>
        <div className="review-list">
          {go.map((item) => (
            <ItemCard key={item.id} item={item} home={home} done={false} />
          ))}
          {stay.length > 0 && (
            <>
              <h3 className="section-label">Will not be removed</h3>
              {stay.map((item) => (
                <ItemCard key={item.id} item={item} home={home} done={false} />
              ))}
            </>
          )}
        </div>
      </div>
      <div className="sheet-foot">
        {removing ? (
          <div className="grow" role="status">
            <span>
              Removing {phase.title || "…"} <span className="muted">({Math.min(phase.step + 1, phase.of)} of {phase.of})</span>
            </span>
            <div className="progress-line fixed">
              <span style={{ width: `${phase.of ? (phase.step / phase.of) * 100 : 0}%` }} />
            </div>
          </div>
        ) : (
          <div className="grow">
            <span className="muted" style={{ fontSize: 12.5 }}>
              {plan.rehearsal
                ? "This is a development build on your real home folder: it shows the plan and removes nothing."
                : anyForGood
                  ? forGood === total
                    ? "All of it is deleted for good and cannot be put back."
                    : "Part of it is deleted for good and cannot be put back. The rest goes to the Trash."
                  : "Everything goes to the Trash. You can put it back from there."}
            </span>
          </div>
        )}
        <button className="btn large" onClick={close} disabled={removing}>
          Back
        </button>
        <button className="btn large danger" disabled={removing || go.length === 0 || plan.rehearsal} onClick={() => setAsking(true)}>
          {removing ? "Removing…" : anyForGood ? <>Remove <Amount bytes={total} />…</> : <>Move <Amount bytes={total} /> to Trash…</>}
        </button>
      </div>
      {asking && !removing && (
        <div className="ask-scrim" onClick={() => setAsking(false)}>
          <div className="ask" role="alertdialog" aria-modal="true" aria-labelledby="ask-title" aria-describedby="ask-text" onClick={(e) => e.stopPropagation()}>
            <div className="ask-icon" aria-hidden>
              <Icon name="trash" size={26} />
            </div>
            <h2 id="ask-title">
              {anyForGood ? "Remove" : "Move"} <Amount bytes={total} /> {anyForGood ? "now?" : "to the Trash?"}
            </h2>
            <p id="ask-text">
              {go.length} {go.length === 1 ? "place" : "places"}.{" "}
              {anyForGood
                ? forGood === total
                  ? "All of it is deleted for good and cannot be put back."
                  : "Part of it is deleted for good and cannot be put back. The rest goes to the Trash."
                : "You can put it back from the Trash."}
            </p>
            <div className="ask-foot">
              <button className="btn danger" onClick={() => void remove(plan)}>
                {anyForGood ? "Remove" : "Move to Trash"}
              </button>
              <button className="btn" autoFocus onClick={() => setAsking(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
