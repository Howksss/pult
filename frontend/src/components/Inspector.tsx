import type { Block, ChecksApi, Graph, ScopesApi } from "../api";
import type { TasksApi } from "../tasks";
import { BlockTasks } from "./BlockTasks";
import { connections, KIND_LABELS, type Connection } from "../graph";
import { STATUS_PRESENTATION } from "../status";
import { ChecksPanel } from "./Checks";
import { Icon } from "./Icon";
import { KindIcon } from "./KindIcon";
import { ScopesPanel } from "./Scopes";
import { StatusBadge, StatusDot } from "./StatusBadge";

interface ConnectionListProps {
  title: string;
  items: Connection[];
  direction: "in" | "out";
  onSelect: (blockId: number) => void;
}

function ConnectionList({ title, items, direction, onSelect }: ConnectionListProps) {
  return (
    <section className="inspector__section">
      <h3 className="inspector__heading">
        {title}
        <span className="inspector__heading-count">{items.length}</span>
      </h3>
      {items.length === 0 ? (
        <p className="inspector__empty">Связей нет</p>
      ) : (
        <ul className="connection-list">
          {items.map(({ link, block }) => (
            <li key={link.id}>
              <button
                type="button"
                className="connection"
                onClick={() => onSelect(block.id)}
                title={`${block.name}: ${STATUS_PRESENTATION[block.status].label}`}
              >
                <KindIcon kind={block.kind} size="sm" />
                <span className="connection__text">
                  <span className="connection__name">{block.name}</span>
                  {link.label && <span className="connection__label">{link.label}</span>}
                </span>
                <StatusDot status={block.status} />
                <Icon
                  name={direction === "in" ? "arrowLeft" : "arrowRight"}
                  className="connection__arrow"
                  size={15}
                />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface InspectorProps {
  graph: Graph;
  block: Block;
  onSelect: (blockId: number) => void;
  onClose: () => void;
  checksApi?: ChecksApi;
  scopesApi?: ScopesApi;
  tasksApi?: TasksApi;
}

export function Inspector({
  graph,
  block,
  onSelect,
  onClose,
  checksApi,
  scopesApi,
  tasksApi,
}: InspectorProps) {
  const { incoming, outgoing } = connections(graph, block.id);
  return (
    <aside className="inspector" aria-label={`Блок ${block.name}`}>
      <header className="inspector__head">
        <span className="inspector__kind">
          <KindIcon kind={block.kind} />
          {KIND_LABELS[block.kind]}
        </span>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Закрыть">
          <Icon name="close" size={18} />
        </button>
      </header>
      <section className="inspector__summary">
        <h2 className="inspector__name">{block.name}</h2>
        <StatusBadge status={block.status} />
        <p className="inspector__description">{block.description ?? "Без описания"}</p>
      </section>
      <ChecksPanel blockId={block.id} refreshKey={graph.generated_at} api={checksApi} />
      <ConnectionList title="Входящие" items={incoming} direction="in" onSelect={onSelect} />
      <ConnectionList title="Исходящие" items={outgoing} direction="out" onSelect={onSelect} />
      <ScopesPanel blockId={block.id} api={scopesApi} />
      <BlockTasks
        projectId={graph.project_id}
        blockId={block.id}
        blockName={block.name}
        api={tasksApi}
      />
    </aside>
  );
}
