import { getCostSummary } from "./cost";
import { comparePieces, getPieceDetails } from "./pieces";
import { editProject, getProject, listProjects, saveToProject } from "./projects";
import { searchPieces } from "./search";
import { shortlistForBrief } from "./shortlist";
import type { ToolDefinition } from "./types";

export const TOOLS = [
  searchPieces,
  shortlistForBrief,
  getPieceDetails,
  comparePieces,
  listProjects,
  getProject,
  saveToProject,
  editProject,
  getCostSummary,
] as unknown as ToolDefinition[];

export * from "./types";
