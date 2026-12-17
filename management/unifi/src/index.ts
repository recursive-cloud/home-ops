import * as pulumi from '@pulumi/pulumi'
import './provider'
import { surveyController } from './survey'
import { fetchNetboxNetworks } from './netbox'

export const controllerSurvey = pulumi.output(surveyController())
export const netboxNetworks = pulumi.output(fetchNetboxNetworks())
