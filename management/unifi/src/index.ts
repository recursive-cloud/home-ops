import * as pulumi from '@pulumi/pulumi'
import './provider'
import { surveyController } from './survey'
import { fetchNetboxNetworks } from './netbox'
import { declareNetworks } from './networks'
import { declarePortProfiles } from './portProfiles'
import { declareZonesAndPolicies } from './zones'

const surveyPromise = surveyController()
const netboxPromise = fetchNetboxNetworks()

export const controllerSurvey = pulumi.output(surveyPromise)
export const netboxNetworks = pulumi.output(netboxPromise)

// Networks are declared after the survey and NetBox reads resolve, then zones,
// policies and port profiles attach to those network resources. The project
// compiles with module commonjs, which rejects top-level await, so an async IIFE
// gives the same ordering.
void (async () => {
  const [survey, netbox] = await Promise.all([surveyPromise, netboxPromise])
  const networks = declareNetworks(survey, netbox)
  declareZonesAndPolicies(survey, networks)
  declarePortProfiles(survey, networks)
})()
