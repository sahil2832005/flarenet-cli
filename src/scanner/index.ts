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
import type { FlarenetConfig, ProjectFacts, ScanResult } from '../types/fn-type-scan.js';
import { loadProject } from './fn-scanner-project.js';

/** Finds what a project needs, and checks it against the FlareNet standard. */
export async function scanProject(projectPath: string): Promise<ScanResult> {
    const project = await loadProject(projectPath);
    const envReads = findEnvReads(project);
    const runtime = detectRuntime(project);
    const services = detectServices(project, envReads);
    const health = detectHealth(project);
    const env = detectEnv(project, envReads, services.value, findDynamicEnvReads(project));
    const framework = detectFramework(project);
    const servers = findServers(project);

    const commands = detectCommands(project, services.value);
    const facts: ProjectFacts = {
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

    return {
        ...runAnalyzers(facts),
        projectName: project.pkg.name ?? path.basename(projectPath),
        framework,
        config: buildConfig(facts, env.value),
        questions: facts.questions,
        unsupported: findUnsupported(facts),
    };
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
