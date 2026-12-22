import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import "./App.css";
import {
  fetchGraph,
  fetchMe,
  logout,
  moveBlock,
  type Graph,
  type Me,
  type MemberProject,
} from "./api";
import { NewProject, SignIn } from "./components/Auth";
import { MembersPanel } from "./components/Members";
import { TaskCard } from "./components/TaskCard";
import { TaskList } from "./components/TaskList";
import { TaskReport } from "./components/TaskReport";
import { BlockNode } from "./components/BlockNode";
import { FlowEdge } from "./components/FlowEdge";
import { Icon } from "./components/Icon";
import { Inspector } from "./components/Inspector";
import { TopBar } from "./components/TopBar";
import {
  countByStatus,
  mergeNodes,
  neighbourhood,
  summarize,
  toEdges,
  toNodes,
  type BlockNode as BlockNodeType,
} from "./graph";
import { useRoute, type Route } from "./route";

const REFRESH_MS = 10_000;
const INSPECTOR_WIDTH = 436;
const nodeTypes = { block: BlockNode };
const edgeTypes = { flow: FlowEdge };

interface BoardProps {
  project: MemberProject;
  me: Me;
  onSwitch: (projectId: number) => void;
  onLogout: () => void;
  blockId?: number | null;
}

function Board({ project, me, onSwitch, onLogout, blockId = null }: BoardProps) {
  const [showMembers, setShowMembers] = useState(false);
  const [graph, setGraph] = useState<Graph | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nodes, setNodes] = useState<BlockNodeType[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(blockId);
  const { fitView, flowToScreenPosition, getNode, getZoom, setCenter, zoomIn, zoomOut } =
    useReactFlow<BlockNodeType>();

  useEffect(() => {
    const controller = new AbortController();
    const load = () =>
      fetchGraph(project.id, controller.signal)
        .then((data) => {
          setGraph(data);
          setNodes((current) => mergeNodes(current, toNodes(data)));
          setError(null);
        })
        .catch((reason: unknown) => {
          if (String(reason).includes("API 401")) {
            onLogout();
          } else if (!controller.signal.aborted) {
            setError(String(reason));
          }
        });
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [project.id, onLogout]);

  useEffect(() => {
    if (blockId !== null) {
      setSelectedId(blockId);
    }
  }, [blockId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const onNodesChange = useCallback(
    (changes: NodeChange<BlockNodeType>[]) =>
      setNodes((current) => applyNodeChanges(changes, current)),
    [],
  );

  const onNodeDragStop = useCallback((_: unknown, node: BlockNodeType) => {
    moveBlock(Number(node.id), node.position.x, node.position.y).catch(() =>
      setNotice("Не удалось сохранить положение блока"),
    );
  }, []);

  const focus = useCallback(
    (blockId: number, always: boolean) => {
      setSelectedId(blockId);
      const node = getNode(String(blockId));
      if (!node) {
        return;
      }
      const width = node.measured?.width ?? 0;
      const height = node.measured?.height ?? 0;
      const corner = flowToScreenPosition({ x: node.position.x + width, y: node.position.y });
      if (!always && corner.x < window.innerWidth - INSPECTOR_WIDTH - 24) {
        return;
      }
      const zoom = getZoom();
      void setCenter(
        node.position.x + width / 2 + INSPECTOR_WIDTH / 2 / zoom,
        node.position.y + height / 2,
        { zoom, duration: 450 },
      );
    },
    [flowToScreenPosition, getNode, getZoom, setCenter],
  );

  const near = useMemo(
    () => (graph ? neighbourhood(graph, selectedId) : null),
    [graph, selectedId],
  );
  const shownNodes = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        selected: Number(node.id) === selectedId,
        className: near && !near.has(Number(node.id)) ? "is-dimmed" : undefined,
      })),
    [nodes, near, selectedId],
  );
  const edges = useMemo(() => (graph ? toEdges(graph, selectedId) : []), [graph, selectedId]);
  const counts = graph ? countByStatus(graph) : null;
  const summary = graph ? summarize(graph) : null;
  const selected = graph?.blocks.find((block) => block.id === selectedId) ?? null;
  const toast = notice ?? (error ? `Не удалось обновить граф: ${error}` : null);

  return (
    <div className="layout">
      <TopBar
        projectId={project.id}
        projects={me.projects}
        userName={me.full_name}
        onSwitchProject={onSwitch}
        onMembers={() => setShowMembers(true)}
        onLogout={onLogout}
        projectName={graph?.project_name ?? null}
        counts={counts}
        summary={summary}
        updatedAt={graph?.generated_at ?? null}
        stale={error !== null}
        onShowBlock={(id) => focus(id, true)}
        screen="board"
        showReport={project.role !== "client"}
      />
      <main className={selected ? "canvas canvas--inspecting" : "canvas"}>
        {graph ? (
          <ReactFlow
            nodes={shownNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            colorMode="dark"
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
            onNodeClick={(_, node) => focus(Number(node.id), false)}
            onPaneClick={() => setSelectedId(null)}
            nodesConnectable={false}
            deleteKeyCode={null}
            fitView
            fitViewOptions={{ padding: 0.18 }}
            minZoom={0.3}
            maxZoom={1.8}
          >
            <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} />
            <Panel position="bottom-left" className="zoom-bar">
              <button
                type="button"
                onClick={() => zoomOut({ duration: 200 })}
                title="Отдалить"
                aria-label="Отдалить"
              >
                <Icon name="zoomOut" size={20} />
              </button>
              <button
                type="button"
                onClick={() => zoomIn({ duration: 200 })}
                title="Приблизить"
                aria-label="Приблизить"
              >
                <Icon name="zoomIn" size={20} />
              </button>
              <button
                type="button"
                onClick={() => fitView({ padding: 0.18, duration: 300 })}
                title="Показать всё"
                aria-label="Показать всё"
              >
                <Icon name="fit" size={19} />
              </button>
            </Panel>
          </ReactFlow>
        ) : (
          <div className="canvas__state">
            {error ? (
              "Граф недоступен"
            ) : (
              <>
                <Icon name="loader" className="spin" size={18} />
                Загружаем граф…
              </>
            )}
          </div>
        )}
        {graph && graph.blocks.length === 0 && (
          <div className="canvas__state">В проекте пока нет блоков</div>
        )}
        {toast && (
          <div className="toast" role="status">
            {toast}
          </div>
        )}
        {showMembers && (
          <MembersPanel
            projectId={project.id}
            myRole={project.role}
            onClose={() => setShowMembers(false)}
          />
        )}
        {graph && selected && (
          <Inspector
            graph={graph}
            block={selected}
            onSelect={(id) => focus(id, true)}
            onClose={() => setSelectedId(null)}
          />
        )}
      </main>
    </div>
  );
}

interface WorkspaceProps {
  project: MemberProject;
  me: Me;
  route: Exclude<Route, { screen: "board" }>;
  onSwitch: (projectId: number) => void;
  onLogout: () => void;
}

function Workspace({ project, me, route, onSwitch, onLogout }: WorkspaceProps) {
  return (
    <div className="layout">
      <TopBar
        projectId={project.id}
        projects={me.projects}
        userName={me.full_name}
        onSwitchProject={onSwitch}
        onLogout={onLogout}
        projectName={project.name}
        counts={null}
        summary={null}
        updatedAt={null}
        stale={false}
        onShowBlock={() => undefined}
        screen={route.screen === "report" ? "report" : "tasks"}
        showReport={project.role !== "client"}
      />
      <main className="workspace">
        {route.screen === "tasks" && <TaskList projectId={project.id} userId={me.id} />}
        {route.screen === "task" && (
          <TaskCard key={route.taskId} taskId={route.taskId} projectId={project.id} />
        )}
        {route.screen === "report" && <TaskReport projectId={project.id} />}
      </main>
    </div>
  );
}

export default function App() {
  const route = useRoute();
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [projectId, setProjectId] = useState(() =>
    Number(new URLSearchParams(window.location.search).get("project")),
  );

  useEffect(() => {
    fetchMe()
      .then(setMe)
      .catch(() => setMe(null));
  }, []);

  const switchProject = useCallback((id: number) => {
    window.history.replaceState(null, "", `?project=${id}${window.location.hash}`);
    setProjectId(id);
  }, []);

  const signOut = useCallback(() => {
    logout()
      .catch(() => undefined)
      .finally(() => setMe(null));
  }, []);

  if (me === undefined) {
    return <div className="auth" />;
  }
  if (me === null) {
    return <SignIn onSignedIn={setMe} />;
  }
  if (me.projects.length === 0) {
    return (
      <NewProject
        onCreated={(created) => {
          setMe({ ...me, projects: [created] });
          switchProject(created.id);
        }}
      />
    );
  }
  const project = me.projects.find((item) => item.id === projectId) ?? me.projects[0];
  if (route.screen !== "board") {
    return (
      <Workspace
        key={project.id}
        project={project}
        me={me}
        route={route}
        onSwitch={switchProject}
        onLogout={signOut}
      />
    );
  }
  return (
    <ReactFlowProvider>
      <Board
        key={project.id}
        project={project}
        me={me}
        onSwitch={switchProject}
        onLogout={signOut}
        blockId={route.blockId}
      />
    </ReactFlowProvider>
  );
}
