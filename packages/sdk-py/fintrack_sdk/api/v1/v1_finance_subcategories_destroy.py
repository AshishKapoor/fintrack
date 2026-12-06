from http import HTTPStatus
from typing import Any
from urllib.parse import quote

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...types import UNSET, Response, Unset


def _get_kwargs(
    id: str,
    *,
    detach: bool | Unset = UNSET,
    reassign_to: int | Unset = UNSET,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["detach"] = detach

    params["reassign_to"] = reassign_to

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "delete",
        "url": "/api/v1/finance/subcategories/{id}/".format(
            id=quote(str(id), safe=""),
        ),
        "params": params,
    }

    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Any | None:
    if response.status_code == 204:
        return None

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Response[Any]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    id: str,
    *,
    client: AuthenticatedClient,
    detach: bool | Unset = UNSET,
    reassign_to: int | Unset = UNSET,
) -> Response[Any]:
    """Delete safely: an unused subcategory goes immediately; a used one
    needs either `reassign_to` (a sibling under the same parent) or
    `detach=true` (keep the postings in the parent category only).
    Without one of those the answer is 409 with the transaction count -
    never a silent change to anybody's history.

    Args:
        id (str):
        detach (bool | Unset):
        reassign_to (int | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any]
    """

    kwargs = _get_kwargs(
        id=id,
        detach=detach,
        reassign_to=reassign_to,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


async def asyncio_detailed(
    id: str,
    *,
    client: AuthenticatedClient,
    detach: bool | Unset = UNSET,
    reassign_to: int | Unset = UNSET,
) -> Response[Any]:
    """Delete safely: an unused subcategory goes immediately; a used one
    needs either `reassign_to` (a sibling under the same parent) or
    `detach=true` (keep the postings in the parent category only).
    Without one of those the answer is 409 with the transaction count -
    never a silent change to anybody's history.

    Args:
        id (str):
        detach (bool | Unset):
        reassign_to (int | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any]
    """

    kwargs = _get_kwargs(
        id=id,
        detach=detach,
        reassign_to=reassign_to,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)
