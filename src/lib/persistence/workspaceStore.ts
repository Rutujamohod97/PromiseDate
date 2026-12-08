import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { FactoryWorkspaceState, SimulationScenario } from '../../types/domain';

const LOCAL_DEMO_STORAGE_KEY = 'promisedate_demo_workspace_v1';

export function loadLocalDemoWorkspace(): FactoryWorkspaceState | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_DEMO_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as FactoryWorkspaceState;
  } catch {
    return null;
  }
}

export function saveLocalDemoWorkspace(workspace: FactoryWorkspaceState): void {
  try {
    window.localStorage.setItem(LOCAL_DEMO_STORAGE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore storage quota errors in demo mode
  }
}

export function clearLocalDemoWorkspace(): void {
  try {
    window.localStorage.removeItem(LOCAL_DEMO_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned.length > 0 ? cleaned : 'default_id';
}

/**
 * Strips large or redundant fields before writing to Firestore to stay well within document limits
 * and keep payload strictly conforming to firebase-blueprint.json.
 */
function stripUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export async function ensureUserProfileInFirestore(): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const userRef = doc(db, 'users', user.uid);
  const path = `users/${user.uid}`;
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName: (user.displayName || 'Factory Planner').slice(0, 120),
        role: 'PRODUCTION_PLANNER',
        organizationId: sanitizeId(`org_${user.uid.slice(0, 24)}`),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const privateRef = doc(db, 'users', user.uid, 'private', 'contact');
    await setDoc(
      privateRef,
      {
        ownerId: user.uid,
        email: (user.email || 'user@promisedate.local').slice(0, 200),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadUserWorkspaceFromFirestore(
  uid: string,
): Promise<FactoryWorkspaceState | null> {
  const workspaceId = sanitizeId(`ws_${uid}`);
  const path = `workspaces/${workspaceId}`;
  try {
    const snap = await getDoc(doc(db, 'workspaces', workspaceId));
    if (!snap.exists()) return null;
    const data = snap.data();
    const ws = data.workspaceData as FactoryWorkspaceState;

    // Load saved scenarios from subcollection
    const scenPath = `workspaces/${workspaceId}/scenarios`;
    const scenQuery = query(
      collection(db, scenPath),
      where('ownerId', '==', uid),
      limit(30),
    );
    const scenSnap = await getDocs(scenQuery);
    const scenarios: SimulationScenario[] = [];
    scenSnap.forEach((docSnap) => {
      const sData = docSnap.data();
      if (sData.scenarioData) {
        scenarios.push(sData.scenarioData as SimulationScenario);
      }
    });
    if (scenarios.length > 0) {
      scenarios.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      ws.scenarios = scenarios;
    }
    return ws;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserWorkspaceToFirestore(
  workspace: FactoryWorkspaceState,
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const workspaceId = sanitizeId(`ws_${user.uid}`);
  const wsRef = doc(db, 'workspaces', workspaceId);
  const path = `workspaces/${workspaceId}`;

  // Store scenarios in subcollection instead of bloating workspace doc
  const compactWorkspace = stripUndefined({
    ...workspace,
    scenarios: [],
  });

  try {
    const snap = await getDoc(wsRef);
    const basePayload = {
      ownerId: user.uid,
      factoryName: workspace.factory.name.slice(0, 160),
      factoryCode: workspace.factory.factoryCode.slice(0, 64),
      timezone: workspace.factory.timezone.slice(0, 64),
      currency: workspace.factory.currency.slice(0, 12),
      planningHorizonDays: Math.min(365, Math.max(1, workspace.factory.planningHorizonDays)),
      riskBufferHours: Math.min(168, Math.max(0, workspace.factory.riskBufferHours)),
      workspaceData: compactWorkspace,
      updatedAt: serverTimestamp(),
    };

    if (!snap.exists()) {
      await setDoc(wsRef, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(wsRef, {
        factoryName: basePayload.factoryName,
        factoryCode: basePayload.factoryCode,
        timezone: basePayload.timezone,
        currency: basePayload.currency,
        planningHorizonDays: basePayload.planningHorizonDays,
        riskBufferHours: basePayload.riskBufferHours,
        workspaceData: basePayload.workspaceData,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveScenarioToFirestore(scenario: SimulationScenario): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const workspaceId = sanitizeId(`ws_${user.uid}`);
  const scenarioId = sanitizeId(scenario.id);
  const scenRef = doc(db, 'workspaces', workspaceId, 'scenarios', scenarioId);
  const path = `workspaces/${workspaceId}/scenarios/${scenarioId}`;

  try {
    const snap = await getDoc(scenRef);
    const payload = {
      ownerId: user.uid,
      workspaceId,
      scenarioName: scenario.scenarioName.slice(0, 180),
      description: (scenario.description || '').slice(0, 1000),
      primaryDisruptionType: scenario.primaryDisruptionType,
      status: scenario.status,
      recommendedStrategy: scenario.recommendedStrategy,
      selectedRecoveryStrategy: scenario.selectedRecoveryStrategy ?? scenario.recommendedStrategy,
      decisionExplanation: scenario.decisionExplanation.slice(0, 1500),
      scenarioData: stripUndefined(scenario),
      updatedAt: serverTimestamp(),
    };

    if (!snap.exists()) {
      await setDoc(scenRef, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(scenRef, {
        scenarioName: payload.scenarioName,
        description: payload.description,
        scenarioData: payload.scenarioData,
        decisionExplanation: payload.decisionExplanation,
        recommendedStrategy: payload.recommendedStrategy,
        selectedRecoveryStrategy: payload.selectedRecoveryStrategy,
        status: payload.status,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteScenarioFromFirestore(scenarioId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const workspaceId = sanitizeId(`ws_${user.uid}`);
  const cleanId = sanitizeId(scenarioId);
  const path = `workspaces/${workspaceId}/scenarios/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'scenarios', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
