import { useEffect, useMemo, useRef, useState } from "react";
import { SearchIcon } from "./Icons";

function rankSearchMatches(items, query, { getCode, getLabel, getGstin }) {
  const list = items || [];
  const raw = String(query || "").trim().toLowerCase();
  const qAlnum = raw.replace(/[^0-9a-z]/g, "");
  if (!raw) {
    return list.slice(0, 40).map((item) => ({ item, rank: 9 }));
  }

  const scored = [];
  for (const item of list) {
    const code = String(getCode(item) || "").trim();
    const label = String(getLabel(item) || "").trim();
    const gstin = String(getGstin ? getGstin(item) || "" : "").trim();

    const codeL = code.toLowerCase();
    const labelL = label.toLowerCase();
    const gstinL = gstin.toLowerCase();
    const gstinAlnum = gstinL.replace(/[^0-9a-z]/g, "");

    let rank = -1;
    if (codeL === raw || (qAlnum && gstinAlnum === qAlnum) || labelL === raw) {
      rank = 0;
    } else if (
      (qAlnum && gstinAlnum.startsWith(qAlnum)) ||
      codeL.startsWith(raw) ||
      (qAlnum && codeL.startsWith(qAlnum))
    ) {
      rank = 1;
    } else if (labelL.startsWith(raw)) {
      rank = 2;
    } else if (labelL.split(/[\s.,/()-]+/).some((w) => w.startsWith(raw))) {
      rank = 3;
    } else if (
      labelL.includes(raw) ||
      codeL.includes(raw) ||
      (qAlnum && gstinAlnum.includes(qAlnum))
    ) {
      rank = 4;
    }

    if (rank >= 0) {
      scored.push({ item, rank, labelL });
    }
  }

  scored.sort((a, b) => a.rank - b.rank || a.labelL.localeCompare(b.labelL));
  return scored;
}

export default function SearchSuggestSelect({
  items = [],
  value = "",
  onChange,
  query: controlledQuery,
  onQueryChange,
  getCode = (item) => item?.code || "",
  getLabel = (item) => item?.name || item?.description || "",
  getGstin = (item) => item?.gstin || "",
  getExtra = (item) => item?.stateName || item?.prefix || "",
  placeholder = "Type name, A/C code, or GSTIN…",
  emptyText = "No matching record found in PostgreSQL.",
  maxItems = 35,
}) {
  const [localQuery, setLocalQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef(null);

  const query = controlledQuery !== undefined ? controlledQuery : localQuery;
  const setQuery = (next) => {
    if (onQueryChange) onQueryChange(next);
    if (controlledQuery === undefined) setLocalQuery(next);
  };

  useEffect(() => {
    const onDocDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, []);

  const allMatches = useMemo(
    () => rankSearchMatches(items, query, { getCode, getLabel, getGstin }),
    [items, query, getCode, getLabel, getGstin]
  );

  const visibleMatches = useMemo(
    () => allMatches.slice(0, maxItems),
    [allMatches, maxItems]
  );

  function pickItem(item) {
    const code = getCode(item);
    onChange?.(code, item);
    setQuery("");
    setOpen(false);
    setActiveIndex(0);
  }

  function handleKeyDown(event) {
    if (!open && (event.key === "ArrowDown" || event.key === "Enter")) {
      setOpen(true);
      return;
    }
    if (!open) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) =>
        visibleMatches.length ? Math.min(visibleMatches.length - 1, prev + 1) : 0
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => Math.max(0, prev - 1));
    } else if (event.key === "Enter") {
      if (visibleMatches[activeIndex]) {
        event.preventDefault();
        pickItem(visibleMatches[activeIndex].item);
      }
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  const trimmed = String(query || "").trim();

  return (
    <div className="suggest-wrap" ref={rootRef}>
      <div className="suggest-input-box">
        <span className="suggest-ico">
          <SearchIcon size={14} />
        </span>
        <input
          type="text"
          className="value-input suggest-input"
          value={query}
          placeholder={placeholder}
          onFocus={() => {
            setOpen(true);
            setActiveIndex(0);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          autoComplete="off"
        />
        {query && (
          <button
            type="button"
            className="suggest-clear"
            title="Clear search"
            onMouseDown={(e) => {
              e.preventDefault();
              setQuery("");
              setOpen(true);
              setActiveIndex(0);
            }}
          >
            ×
          </button>
        )}
      </div>

      {open && (
        <div className="suggest-dropdown" role="listbox">
          <div className="suggest-head">
            <span>
              {trimmed
                ? `${allMatches.length} match${allMatches.length === 1 ? "" : "es"} for "${trimmed}"`
                : `Top ${visibleMatches.length} of ${items.length} records (type name, code, or GSTIN)`}
            </span>
          </div>

          {visibleMatches.length === 0 ? (
            <div className="suggest-empty">{emptyText}</div>
          ) : (
            <div className="suggest-list">
              {visibleMatches.map(({ item }, idx) => {
                const code = getCode(item);
                const label = getLabel(item);
                const gstin = getGstin ? getGstin(item) : "";
                const extra = getExtra ? getExtra(item) : "";
                const isSelected =
                  Boolean(value) && String(code).toUpperCase() === String(value).toUpperCase();
                const isActive = idx === activeIndex;

                return (
                  <button
                    type="button"
                    key={code}
                    role="option"
                    aria-selected={isSelected}
                    className={`suggest-option ${isActive ? "active" : ""} ${isSelected ? "selected" : ""}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickItem(item);
                    }}
                  >
                    <div className="suggest-opt-main">
                      <span className="suggest-code">{code}</span>
                      <strong className="suggest-name">{label}</strong>
                    </div>
                    <div className="suggest-opt-meta">
                      {gstin ? (
                        <span className="suggest-gstin">{gstin}</span>
                      ) : (
                        <span className="suggest-no-gst">No GSTIN</span>
                      )}
                      {extra && <span className="suggest-extra">{extra}</span>}
                      {isSelected && <span className="suggest-picked">Selected</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
