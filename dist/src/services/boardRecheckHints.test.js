"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const boardProductClassifier_1 = require("./boardProductClassifier");
(0, node_test_1.default)('computeBoardRecheckHints does NOT flag a board log that matched a PO or a loaded/fulfilled requirement', () => {
    // Case 1: Duncan Odhiambo has a verified PO board (White Particle 18mm) and another pending board (Dark Grey Particle 18mm)
    const withPoMatch = (0, boardProductClassifier_1.computeBoardRecheckHints)({
        expectedRequirements: [
            { key: '100:20', partnerId: 500, clientName: 'DUNCAN ODHIAMBO', productId: 20, productName: 'Dark Grey Particle 18mm', isFulfilled: false },
        ],
        loggedBoards: [
            { id: 'log-1', partnerId: 500, clientName: 'DUNCAN ODHIAMBO', productId: 10, productName: 'White Particle 18mm', hasVerifiedMatch: true },
        ],
    });
    strict_1.default.equal(withPoMatch.byLogId['log-1'], undefined);
    strict_1.default.equal(withPoMatch.byExpectedKey['100:20'], undefined);
    // Case 2: Client expected BOTH White Particle 18mm (now loaded/fulfilled) and Dark Grey Particle 18mm (still pending)
    const withLoadedRequirement = (0, boardProductClassifier_1.computeBoardRecheckHints)({
        expectedRequirements: [
            { key: '100:10', partnerId: 500, clientName: 'DUNCAN ODHIAMBO', productId: 10, productName: 'White Particle 18mm', isFulfilled: true },
            { key: '100:20', partnerId: 500, clientName: 'DUNCAN ODHIAMBO', productId: 20, productName: 'Dark Grey Particle 18mm', isFulfilled: false },
        ],
        loggedBoards: [
            { id: 'log-2', partnerId: 500, clientName: 'DUNCAN ODHIAMBO', productId: 10, productName: 'White Particle 18mm', hasVerifiedMatch: false },
        ],
    });
    strict_1.default.equal(withLoadedRequirement.byLogId['log-2'], undefined);
    strict_1.default.equal(withLoadedRequirement.byExpectedKey['100:20'], undefined);
});
(0, node_test_1.default)('computeBoardRecheckHints still flags genuine substrate and color mismatches on unverified logs', () => {
    const result = (0, boardProductClassifier_1.computeBoardRecheckHints)({
        expectedRequirements: [
            { key: '200:30', partnerId: 600, clientName: 'CLIENT A', productId: 30, productName: 'Light Grey MDF 18mm', isFulfilled: false },
            { key: '201:40', partnerId: 700, clientName: 'CLIENT B', productId: 40, productName: 'Light Grey MDF 18mm', isFulfilled: false },
        ],
        loggedBoards: [
            { id: 'log-type', partnerId: 600, clientName: 'CLIENT A', productId: 31, productName: 'Light Grey Particle 18mm', hasVerifiedMatch: false },
            { id: 'log-color', partnerId: 700, clientName: 'CLIENT B', productId: 41, productName: 'White MDF 18mm', hasVerifiedMatch: false },
        ],
    });
    strict_1.default.equal(result.byLogId['log-type']?.badge, 'Recheck Type');
    strict_1.default.equal(result.byExpectedKey['200:30']?.badge, 'Recheck Type');
    strict_1.default.equal(result.byLogId['log-color']?.badge, 'Recheck Color');
    strict_1.default.equal(result.byExpectedKey['201:40']?.badge, 'Recheck Color');
});
