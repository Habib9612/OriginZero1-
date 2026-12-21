/**
 * OriginZero Bootstrap — Global Intelligence Engine (GIE-02..GIE-05) Services & Router.
 */
import type {Router} from 'express';
import {
  EntityService,
  OntologyService,
  RelationshipService,
  VerificationService,
  createGieRouter,
} from '../global-intelligence/index.ts';

export interface GieServices {
  ontologyService: OntologyService;
  entityService: EntityService;
  relationshipService: RelationshipService;
  verificationService: VerificationService;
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

  return {
    ontologyService,
    entityService,
    relationshipService,
    verificationService,
  };
}

export function createGieMountedRouter(): {services: GieServices; router: Router} {
  const services = createGieServices();
  const router = createGieRouter(services.ontologyService, {
    entityService: services.entityService,
    relationshipService: services.relationshipService,
    verificationService: services.verificationService,
  });
  return {services, router};
}
