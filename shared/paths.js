'use strict';
const posix = require('node:path').posix;

const WORKSPACE_ROOT = '/home/student/workspace';
const CLOUD_ROOT = '/home/student/cloud';

function validateProjectDirectory(value) {
    if (typeof value !== 'string' || value.length > 4096 || value.endsWith('/.') || !value.startsWith('/') || /[\x00-\x1f\x7f\\]/.test(value) || value.split('/').includes('..')) {
        throw new Error('Invalid project destination.');
    }
    const normalized = posix.normalize(value);
    return normalized === '/' ? '/' : normalized.replace(/\/$/, '');
}

function validVersion(value) {
    return typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
}

function metadataVersion(value) {
    return typeof value==='string' && /^metadata-[a-f0-9]{64}$/.test(value);
}

function validateFolderName(value) {
    if (typeof value !== 'string' || !value.trim() || value === '.' || value === '..' ||
        value.startsWith('.synq-part-') || !value.isWellFormed() || /[:*?"<>|]/.test(value) || /[/\\\x00-\x1f\x7f]/.test(value) || Buffer.byteLength(value, 'utf8') > 255) {
        throw new Error('Use a folder name of up to 255 bytes, without slashes or control characters.');
    }
    return value;
}

function validateProjectName(value) {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(value)) {
        throw new Error('Use 1–80 letters, numbers, underscores or hyphens for the project name.');
    }
    return value;
}

function validateFilePath(value) {
    if (typeof value !== 'string' || value.length > 4096 || value.endsWith('/.') || /[\x00-\x1f\x7f\\]/.test(value) ||
        !value.startsWith('/') || value.split('/').includes('..')) {
        throw new Error('Invalid workspace file path');
    }
    const normalized = posix.normalize(value);
    if (normalized.endsWith('/')) throw new Error('Invalid workspace file path');
    return normalized;
}

function mainFile(project, lang, projectPath) {
    if (typeof project !== 'string' || !project || /[/\\]/.test(project)) throw new Error('Invalid project');
    const ext = { python: 'py', cpp: 'cpp', c: 'c' }[lang];
    if (!ext) throw new Error('Unsupported source language');
    const directory = projectPath == null ? `${WORKSPACE_ROOT}/${project}`
        : validateProjectDirectory(projectPath);
    return validateFilePath(`${directory}/main.${ext}`);
}

module.exports={validVersion,metadataVersion,WORKSPACE_ROOT,CLOUD_ROOT,validateProjectDirectory,validateProjectName,
    validateFolderName,validateFilePath,mainFile};
