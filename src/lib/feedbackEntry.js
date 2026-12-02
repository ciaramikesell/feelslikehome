// Account & Settings' way into the one mounted Feedback drawer (native iPhone
// layout, where the floating tab is hidden). Kept as its own small module so
// Account's source never names a plan, tier or beta entitlement.
import { openBetaFeedback, shouldShowBetaFeedback } from './betaFeedback.js';

export const openFeedbackDrawer = (opener) => openBetaFeedback(opener);
export const feedbackAvailable = () => shouldShowBetaFeedback();
