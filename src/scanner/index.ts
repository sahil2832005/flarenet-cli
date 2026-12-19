import path from 'node:path';
import { runAnalyzers } from '../analyzers/index.js';
import { detectCommands, findProcessQuestions } from '../detectors/fn-detector-commands.js';
import { findDynamicEnvReads, findEnvReads } from '../detectors/fn-detector-env-reads.js';
import { detectEnv } from '../detectors/fn-detector-env.js';
import { DEFAULT_HEALTH_PATH, detectHealth } from '../detectors/fn-detector-health.js';
import { detectRuntime } from '../detectors/fn-detector-runtime.js';
import { findServers } from '../detectors/fn-detector-server.js';
import { detectServices, standardUrlName } from '../detectors/fn-detector-services.js';
import { findServiceHints } from '../detectors/fn-detector-hints.js';
import {
    detectFramework,
    findExternalServices,
    findUnsupported,
} from '../detectors/fn-detector-support.js';
import type { Answers, FlarenetConfig, ProjectFacts, ScanResult } from '../types/fn-type-scan.js';
import { FLARENET_FILE } from '../utils/fn-util-flarenet-file.js';
import { readInProject } from '../utils/fn-util-safe-file.js';
import { plainValue } from '../utils/fn-util-text.js';
import { applyAnswers } from './fn-scanner-answers.js';
import { loadProject } from './fn-scanner-project.js';

// The longest name that npm allows.
const MAX_PROJECT_NAME = 214;

/**
 * Finds what a project needs, and checks it against the FlareNet standard.
 * Uses the answers saved in flarenet.json, unless other answers are given.
 */
export async function scanProject(projectPath: string, answers?: Answers): Promise<ScanResult> {
    const project = await loadProject(projectPath);
    const envReads = findEnvReads(project);
    const runtime = detectRuntime(project);
    const services = detectServices(project, envReads);
    const health = detectHealth(project);
    const env = detectEnv(project, envReads, services.value, findDynamicEnvReads(project));
    const framework = detectFramework(project);
    const servers = findServers(project);

    const commands = detectCommands(project, services.value);
    const found: ProjectFacts = {
        project,
        framework,
        envReads,
        runtime: runtime.value,
        commands,
        health: health.value,
        services: services.value,
        servers,
        questions: [
            ...[runtime, services, health, env].flatMap(({ questions }) => questions),
            ...findProcessQuestions(project, commands),
            ...findServiceHints(project, envReads, services.value, services.questions),
            ...findExternalServices(project),
        ],
    };

    const scan = applyAnswers(found, env.value, answers ?? (await readSavedAnswers(projectPath)));
    const { facts } = scan;
    const config = buildConfig(facts, scan.env);
    if (Object.keys(scan.answers).length > 0) config.answers = scan.answers;

    // The names and texts come from the project, and the CLI prints them.
    return plainValue({
        ...runAnalyzers(facts),
        projectName: (project.pkg.name ?? path.basename(projectPath)).slice(0, MAX_PROJECT_NAME),
        framework,
        config,
        variables: [...new Set(envReads.map(({ name }) => name))].sort(),
        questions: facts.questions,
        unreadable: project.unreadable,
        // A question about a choice of database means SQLite is not the only option.
        unsupported: [
            ...new Set([
                ...findUnsupported({ ...facts, questions: found.questions }),
                ...scan.blocked,
            ]),
        ],
    });
}

// A missing or broken file has no answers. The CLI writes it again from the scan.
async function readSavedAnswers(projectPath: string): Promise<Answers> {
    try {
        const saved: unknown = JSON.parse((await readInProject(projectPath, FLARENET_FILE)) ?? '');
        const answers = (saved as { answers?: unknown } | null)?.answers;
        return answers && typeof answers === 'object' ? (answers as Answers) : {};
    } catch {
        return {};
    }
}

// Fills gaps with the values that the fixes of the open issues lead to.
function buildConfig(facts: ProjectFacts, env: FlarenetConfig['env']): FlarenetConfig {
    const needs = facts.services.map(({ type, evidence }) => [
        type,
        { env: standardUrlName(type, facts.services), evidence },
    ]);
    return {
        version: 1,
        runtime: {
            node: facts.runtime.node,
            packageManager: facts.runtime.packageManager ?? 'npm',
        },
        commands: facts.commands,
        health: facts.health ?? DEFAULT_HEALTH_PATH,
        needs: Object.fromEntries(needs),
        env,
    };
}
