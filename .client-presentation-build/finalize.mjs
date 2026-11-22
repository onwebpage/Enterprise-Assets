import path from "node:path";
import { pathToFileURL } from "node:url";

const workspaceDir = "C:/projects/Enterprise-Assets";
const skillDir = "C:/Users/aliya/.codex/plugins/cache/openai-primary-runtime/presentations/26.1119.11507/skills/presentations";
const buildDir = path.join(workspaceDir, ".client-presentation-build");
const finalPath = path.join(workspaceDir, "docs/client/ZorvanI-ERP-Phases-1-5-Client-Presentation.pptx");
const { finalizePresentation } = await import(pathToFileURL(path.join(skillDir, "container_tools/artifact_tool_utils.mjs")).href);

const result = await finalizePresentation({
  explicitTotalSlideCount: 14,
  requiredNativeTableOwnerSlides: [],
  requiredNativeChartOwnerSlides: [],
  workspaceDir,
  candidatePath: path.join(buildDir, "candidate.pptx"),
  finalPath,
  pythonExecutable: "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1119-907-0_26.1119.907.0_x64__3k8sg7r9htsxt/dependencies/python/python.exe",
  integrityValidatorPath: path.join(skillDir, "container_tools/inspect_presentation_package_integrity.py"),
  layoutValidatorPath: path.join(skillDir, "container_tools/inspect_presentation_layout_geometry.py"),
  layoutArgs: ["--expected-slide-size-emu", "12192000,6858000", "--validate-heading-fit"],
  fontPolicy: { basis: "design", families: ["Arial"] },
  verifyArtifactToolImport: true,
  receiptPath: path.join(buildDir, "validation.json"),
});

console.log(JSON.stringify(result, null, 2));
