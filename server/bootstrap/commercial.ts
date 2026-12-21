/**
 * OriginZero Bootstrap — Commercial Billing, Metering, Quotas & Onboarding Services.
 */
import type {Router} from 'express';
import type {OriginZeroConfig} from '../config/env.ts';
import {CommercialStore} from '../model-intelligence/commercial/commercialStore.ts';
import {MeteringService} from '../model-intelligence/commercial/meteringService.ts';
import {OnboardingService} from '../model-intelligence/commercial/onboardingService.ts';
import {PaymentRouterService} from '../model-intelligence/commercial/paymentProvider.ts';
import {PricingEngine} from '../model-intelligence/commercial/pricingEngine.ts';
import {QuotaEngine} from '../model-intelligence/commercial/quotaEngine.ts';
import {createCommercialWebhookRouter} from '../model-intelligence/commercial/routes.ts';

export interface CommercialServices {
  commercialStore: CommercialStore;
  meteringService: MeteringService;
  pricingEngine: PricingEngine;
  paymentRouter: PaymentRouterService;
  quotaEngine: QuotaEngine;
  onboardingService: OnboardingService;
  webhookRouter: Router;
}

export function createCommercialServices(config: OriginZeroConfig): CommercialServices {
  const commercialStore = new CommercialStore();
  const meteringService = new MeteringService(commercialStore);
  const pricingEngine = new PricingEngine(commercialStore);
  const paymentRouter = new PaymentRouterService({
    store: commercialStore,
    pricing: pricingEngine,
    config,
  });
  const quotaEngine = new QuotaEngine({
    store: commercialStore,
    pricing: pricingEngine,
  });
  const onboardingService = new OnboardingService(commercialStore);
  const webhookRouter = createCommercialWebhookRouter(paymentRouter);

  return {
    commercialStore,
    meteringService,
    pricingEngine,
    paymentRouter,
    quotaEngine,
    onboardingService,
    webhookRouter,
  };
}
