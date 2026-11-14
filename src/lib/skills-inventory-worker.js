"use strict";
const { parentPort } = require("node:worker_threads");
try {
  const skills = require("./skills-manager");
  parentPort.postMessage({ targets: skills.targetList(), skills: skills.listInstalledSkills(), sharedRecovery: skills.listSharedSkillRecovery() });
} catch (error) { parentPort.postMessage({ error: error.message }); }
