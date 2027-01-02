/**
 * OriginZero Bootstrap — Global Intelligence Engine (GIE-02..GIE-07) Services & Router.
 */
import type {Router} from 'express';
import {
  AcquisitionService,
  AcquisitionStore,
  AlignmentService,
  AlignmentStore,
  EntityService,
  OntologyService,
  PromotionService,
  RelationshipService,
  VerificationService,
  createGieRouter,
} from '../global-intelligence/index.ts';

export interface GieServices {
  ontologyService: OntologyService;
  entityService: EntityService;
  relationshipService: RelationshipService;
  verificationService: VerificationService;
  alignmentService: AlignmentService;
  promotionService: PromotionService;
  acquisitionService: AcquisitionService;
}

export function createGieServices(): GieServices {
  const ontologyService = new OntologyService();
  const entityService = new EntityService({ontologyService});
  const relationshipService = new RelationshipService({
    ontologyService,
    entityService,
  });
  const verificationService = new VerificationService({
    ontologyService,
    entityService,
    relationshipService,
  });
  const alignmentStore = new AlignmentStore();
  const alignmentService = new AlignmentService({
    ontologyService,
    store: alignmentStore,
  });
  const promotionService = new PromotionService({
    ontologyService,
    alignmentStore,
    alignmentService,
  });
  const acquisitionStore = new AcquisitionStore();
  const acquisitionService = new AcquisitionService({
    ontologyService,
    entityService,
    relationshipService,
    verificationService,
    store: acquisitionStore,
  });

  return {
    ontologyService,
    entityService,
    relationshipService,
    verificationService,
    alignmentService,
    promotionService,
    acquisitionService,
  };
}

export function createGieMountedRouter(): {services: GieServices; router: Router} {
  const services = createGieServices();
  const router = createGieRouter(services.ontologyService, {
    entityService: services.entityService,
    relationshipService: services.relationshipService,
    verificationService: services.verificationService,
    alignmentService: services.alignmentService,
    promotionService: services.promotionService,
    acquisitionService: services.acquisitionService,
  });
  return {services, router};
}
